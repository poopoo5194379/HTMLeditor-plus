import { languageOptions, translateRuntimeNotice, type InterfaceLanguage, type LanguagePreference, type Message, type Translate } from "./i18n";
import { EditableFileView, Notice, Platform, setIcon, TFile, type WorkspaceLeaf } from "obsidian";
import { CommandPayloadSchema } from "./core/domain/commands/schema";
import type {
  EditorToHostMessage, HostToEditorPayload
} from "./core/editor-runtime/protocol";
import { DocumentSession } from "./document-session";
import { EditorInspector } from "./editor-inspector";
import { DataGridModal } from "./data-grid-modal";
import { editHtmlTable, readHtmlTable } from "./html-table";
import type { InspectorSelection } from "./inspector-selection";
import { EMBEDDED_CANVAS_REQUEST, EMBEDDED_CANVAS_URL } from "./embedded-canvas";
import { prepareCanvasDocument, type CanvasDocument, type FileResources } from "./canvas-document";
import { addHeadingAnchors, localDocumentLink, makeDocumentHref, readHtmlKnowledge, readHtmlProperties, writeHtmlProperties, type HtmlAnchor, type HtmlProperties } from "./html-knowledge";
import { ChaptersModal, LinkFileModal, PropertiesModal } from "./knowledge-modals";
import { htmlEmbedMarkdown } from "./html-embed-fragment";
import { ReaderTools } from "./reader-tools";

export const VIEW_TYPE = "sierrastudio-html";

type FrameMessage = Exclude<EditorToHostMessage, { type: "selection" }> | {
  source: "html-studio-agent";
  type: "selection";
  selection: InspectorSelection;
} | {
  source: "html-studio-agent";
  type: "save-request" | "flushed";
};

class FileChanged extends Error {}

export class HtmlEditorView extends EditableFileView {
  private session: DocumentSession | null = null;
  private activeFile: TFile | null = null;
  private frame: HTMLIFrameElement | null = null;
  private canvas: CanvasDocument | null = null;
  private waitingForSource = false;
  private port: MessagePort | null = null;
  private navigationPort: MessagePort | null = null;
  private fragment = "";
  private renderId = 0;
  private reading = true;
  private ready = false;
  private running = false;
  private changedOnDisk = false;
  private refreshAfterCommand = false;
  private mounted = false;
  private flushPending: Promise<void> | null = null;
  private finishFlush: (() => void) | null = null;
  private timeout: number | undefined;
  private stage!: HTMLElement;
  private stageContent!: HTMLElement;
  private inspector!: HTMLElement;
  private inspectorPanel!: EditorInspector;
  private restoreNodeId: string | undefined;
  private message!: HTMLElement;
  private status!: HTMLElement;
  private details!: HTMLElement;
  private modeButton!: HTMLButtonElement;
  private undoButton!: HTMLButtonElement;
  private redoButton!: HTMLButtonElement;
  private saveButton!: HTMLButtonElement;
  private reloadButton!: HTMLButtonElement;
  private copyButton!: HTMLButtonElement;
  private propertiesButton!: HTMLButtonElement;
  private chaptersButton!: HTMLButtonElement;
  private fullscreenButton!: HTMLButtonElement;
  private findButton!: HTMLButtonElement;
  private fullscreenFindButton!: HTMLButtonElement;
  private readerTools!: ReaderTools;
  private exitFullscreenButton!: HTMLButtonElement;
  private linkButton!: HTMLButtonElement;
  private textSelected = false;
  private inspectorButton!: HTMLButtonElement;
  private historyGroup!: HTMLElement;
  private fileTitle!: HTMLElement;
  private filePath!: HTMLElement;
  private shortcut!: HTMLElement;
  private inspectorCollapsed = false;
  private languageControl!: HTMLSelectElement;
  private languageLabel!: HTMLElement;
  private currentMessage = () => "";
  private readonly t: Translate;

  constructor(
    leaf: WorkspaceLeaf, private readonly resources: FileResources,
    private readonly drafts: WeakMap<TFile, DocumentSession>, private readonly language: InterfaceLanguage,
    private readonly openLink: (file: TFile, fragment: string, leaf: WorkspaceLeaf) => Promise<void>
  ) {
    super(leaf);
    this.t = language.translate;
  }

  getViewType(): string { return VIEW_TYPE; }
  getIcon(): string { return "file-code"; }
  canAcceptExtension(extension: string): boolean { return /^(html|htm)$/i.test(extension); }

  getEphemeralState(): Record<string, unknown> {
    return { ...super.getEphemeralState(), subpath: this.fragment ? "#" + this.fragment : undefined };
  }

  setEphemeralState(state: unknown): void {
    super.setEphemeralState(state);
    const subpath = (state as { subpath?: unknown } | null)?.subpath;
    if (typeof subpath === "string") this.jumpToChapter(subpath.replace(/^#/, ""));
  }

  async refreshAfterLinkUpdate(file: TFile): Promise<void> {
    if (this.activeFile === file && this.reading && !this.session?.dirty) await this.reload();
  }

  async onOpen(): Promise<void> {
    this.mount();
  }

  private mount(): void {
    if (this.mounted) return;
    this.mounted = true;
    this.contentEl.addClass("ss-html-editor");
    const frameWindow = this.contentEl.ownerDocument.defaultView ?? window;
    this.registerDomEvent(frameWindow, "message", this.connectFrame);
    this.registerEvent(this.app.vault.on("modify", (file) => {
      if (file === this.activeFile) void this.checkDisk();
    }));
    const toolbar = this.contentEl.createDiv({ cls: "ss-html-toolbar" });
    const identity = toolbar.createDiv({ cls: "ss-html-file" });
    setIcon(identity.createSpan({ cls: "ss-html-file-icon", attr: { "aria-hidden": "true" } }), "file-code");
    const filename = identity.createDiv({ cls: "ss-html-file-name" });
    this.fileTitle = filename.createDiv({ cls: "ss-html-file-title" });
    this.filePath = filename.createDiv({ cls: "ss-html-file-path" });

    const controls = toolbar.createDiv({ cls: "ss-html-toolbar-controls" });
    const documents = controls.createDiv({ cls: "ss-html-toolbar-group ss-html-document-actions" });
    this.propertiesButton = this.button(documents, "file-text", () => this.openProperties());
    this.chaptersButton = this.button(documents, "list-tree", () => this.openChapters());
    this.findButton = this.button(documents, "search", () => this.readerTools.open());
    this.fullscreenButton = this.button(documents, "maximize", () => this.toggleFullscreen());
    this.linkButton = this.button(documents, "link", () => this.openInternalLink());
    this.linkButton.addEventListener("mousedown", (event) => event.preventDefault());
    this.historyGroup = controls.createDiv({ cls: "ss-html-toolbar-group ss-html-history" });
    this.undoButton = this.button(this.historyGroup, "undo-2", () => this.step(false), "ss-html-icon-only");
    this.redoButton = this.button(this.historyGroup, "redo-2", () => this.step(true), "ss-html-icon-only");

    const languageField = controls.createEl("label", { cls: "ss-html-language" });
    this.languageLabel = languageField.createSpan({ cls: "ss-html-language-icon", attr: { "aria-hidden": "true" } });
    setIcon(this.languageLabel, "languages");
    this.languageControl = languageField.createEl("select", { cls: "dropdown" });
    this.refreshLanguageControl();
    this.languageControl.addEventListener("change", async () => {
      const next = this.languageControl.value as LanguagePreference;
      this.languageControl.disabled = true;
      try {
        await this.language.changeLanguage(next);
      } finally {
        this.languageControl.value = this.language.languagePreference;
        this.languageControl.disabled = false;
      }
    });
    const primary = controls.createDiv({ cls: "ss-html-toolbar-group ss-html-workflow" });
    this.inspectorButton = this.button(primary, "panel-right", () => {
      this.inspectorCollapsed = !this.inspectorCollapsed;
      this.updateToolbar();
    }, "ss-html-icon-only ss-html-inspector-toggle");
    this.modeButton = this.button(primary, "pencil", () => this.toggleMode(), "ss-html-mode");
    this.saveButton = this.button(primary, "save", () => this.save(), "mod-cta ss-html-save");

    const layout = this.contentEl.createDiv({ cls: "ss-html-layout" });
    this.stage = layout.createDiv({ cls: "ss-html-canvas" });
    this.readerTools = new ReaderTools(this.stage, this.t, (anchor) => {
      const file = this.activeFile!;
      const saved = readHtmlKnowledge(this.session!.source).anchors.find(item => item.id === anchor);
      return this.app.fileManager.generateMarkdownLink(file, "", saved ? "#" + encodeURIComponent(saved.id) : "");
    });
    this.fullscreenFindButton = this.button(this.stage, "search", () => this.readerTools.open(),
      "ss-html-fullscreen-find ss-html-icon-only");
    this.fullscreenFindButton.hidden = true;
    this.registerDomEvent(this.contentEl, "keydown", (event) => {
      if (!this.reading || !this.navigationPort || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      event.stopPropagation();
      this.readerTools.open();
    }, true);
    this.exitFullscreenButton = this.button(this.stage, "minimize", () => this.toggleFullscreen(), "ss-html-exit-fullscreen");
    this.exitFullscreenButton.hidden = true;
    this.stageContent = this.stage.createDiv({ cls: "ss-html-canvas-content" });
    this.registerDomEvent(this.stage, "fullscreenchange", () => {
      const active = this.stage.ownerDocument.fullscreenElement === this.stage;
      this.exitFullscreenButton.hidden = !active;
      this.fullscreenFindButton.hidden = !active;
      (active ? this.exitFullscreenButton : this.fullscreenButton).focus({ preventScroll: true });
    });
    this.inspector = layout.createDiv({ cls: "ss-html-inspector" });
    this.inspectorPanel = new EditorInspector(this.app, this.inspector, this.t, {
      send: (payload) => this.send(payload),
      editTable: (tableId) => { void this.openTable(tableId); },
      imageSource: (value) => {
        const source = this.canvas?.restoreAuthorUrls(value);
        return typeof source === "string" ? source : "";
      },
      replaceImage: (path) => {
        this.refreshAfterCommand = true;
        this.send({ action: "set-attribute", name: "src", value: path });
      }
    });
    this.details = this.contentEl.createEl("details", { cls: "ss-html-details" });
    const footer = this.contentEl.createDiv({ cls: "ss-html-footer" });
    this.status = footer.createSpan({ cls: "ss-html-status", attr: { role: "status" } });
    this.message = footer.createDiv({ cls: "ss-html-message", attr: { role: "status" } });
    const footerActions = footer.createDiv({ cls: "ss-html-footer-actions" });
    this.reloadButton = this.button(footerActions, "rotate-ccw", () => this.reload());
    this.copyButton = this.button(footerActions, "copy", () => this.saveCopy());
    this.shortcut = footerActions.createEl("kbd", { cls: "ss-html-shortcut", text: Platform.isMacOS ? "⌘ S" : "Ctrl + S" });
    this.inspectorPanel.setSelection(null);
    this.updateToolbar();
  }

  async onLoadFile(file: TFile): Promise<void> {
    this.mount();
    this.activeFile = file;
    this.setMessage(() => "");
    try {
      const draft = this.drafts.get(file);
      const current = await this.app.vault.read(file);
      if (this.activeFile !== file) return;
      this.session = draft ?? new DocumentSession(current);
      if (draft) this.drafts.delete(file);
      this.changedOnDisk = Boolean(draft && draft.source !== current);
      this.reading = !draft;
      if (draft) this.setMessage(() => this.t("已恢复此标签页里未保存的更改。"));
      await this.render();
    } catch (error) {
      this.report("读取 HTML 失败", error);
      this.updateToolbar();
    }
  }

  async onUnloadFile(file: TFile): Promise<void> {
    if (this.activeFile !== file) return;
    await this.flush();
    if (this.session?.dirty) this.drafts.set(file, this.session);
    this.reset();
  }

  async onClose(): Promise<void> {
    if (this.activeFile) await this.onUnloadFile(this.activeFile);
    this.reset();
  }

  async onRename(file: TFile): Promise<void> {
    await super.onRename(file);
    if (this.activeFile === file) {
      await this.flush();
      await this.render();
    }
  }

  private reset(): void {
    this.renderId++;
    this.activeFile = null;
    this.session = null;
    this.changedOnDisk = false;
    this.fragment = "";
    this.closeFrame();
    this.updateToolbar();
  }

  private button(parent: HTMLElement, icon: string, action: () => void | Promise<void>, cls = ""): HTMLButtonElement {
    const button = parent.createEl("button", { cls: `ss-html-chrome-button ${cls}`, attr: { type: "button" } });
    setIcon(button.createSpan({ cls: "ss-html-button-icon", attr: { "aria-hidden": "true" } }), icon);
    button.createSpan({ cls: "ss-html-button-label" });
    button.addEventListener("click", () => { void action(); });
    return button;
  }

  private labelButton(button: HTMLButtonElement, label: Message, shortLabel: Message = label): void {
    const title = this.t(label);
    button.title = title;
    button.setAttribute("aria-label", title);
    button.querySelector(".ss-html-button-label")?.setText(this.t(shortLabel));
  }

  refreshLanguage(): void {
    if (!this.mounted) return;
    this.updateToolbar();
    this.refreshLanguageControl();
    this.readerTools.refreshLanguage();
    this.inspectorPanel.refreshLanguage();
    this.renderMessage();
    if (this.frame) this.frame.title = this.t("HTML 画布");
    if (this.canvas?.issues.length) {
      this.details.querySelector("summary")?.setText(this.t("有资源未载入（{0}）", this.canvas.issues.length));
    }
  }

  private refreshLanguageControl(): void {
    this.languageLabel.title = this.t("界面语言");
    this.languageControl.setAttribute("aria-label", this.t("界面语言"));
    this.languageControl.empty();
    for (const [value, text] of languageOptions(this.t)) {
      this.languageControl.createEl("option", { text, value });
    }
    this.languageControl.value = this.language.languagePreference;
  }

  private updateToolbar(): void {
    if (!this.mounted) return;
    const path = this.activeFile?.parent?.path;
    this.fileTitle.setText(this.activeFile?.name ?? "HTMLeditor+");
    this.fileTitle.title = this.activeFile?.path ?? "";
    this.filePath.setText(path && path !== "/" ? path.replaceAll("/", " / ") : "");
    this.filePath.hidden = !path || path === "/";
    const mode = this.reading ? "read" : "edit";
    if (this.contentEl.dataset.mode !== mode) {
      const icon = this.modeButton.querySelector<HTMLElement>(".ss-html-button-icon");
      if (icon) setIcon(icon, this.reading ? "pencil" : "eye");
      this.contentEl.dataset.mode = mode;
    }
    this.labelButton(this.modeButton, this.reading ? "进入编辑" : "返回阅读");
    this.modeButton.toggleClass("mod-cta", this.reading && !this.session?.dirty);
    this.labelButton(this.undoButton, "撤销");
    this.labelButton(this.redoButton, "重做");
    this.labelButton(this.saveButton, "保存");
    this.labelButton(this.reloadButton, "读取磁盘版本");
    this.labelButton(this.copyButton, "另存编辑副本");
    this.labelButton(this.propertiesButton, "HTML 文件属性", "文件属性");
    this.labelButton(this.chaptersButton, "HTML 章节", "章节");
    this.labelButton(this.fullscreenButton, "全屏阅读");
    this.labelButton(this.findButton, "在当前 HTML 中查找", "页内查找");
    this.labelButton(this.fullscreenFindButton, "在当前 HTML 中查找");
    this.findButton.hidden = !this.reading;
    this.findButton.disabled = !this.navigationPort;
    this.labelButton(this.exitFullscreenButton, "退出全屏");
    this.fullscreenButton.hidden = !this.reading || !this.stage.ownerDocument.fullscreenEnabled;
    this.fullscreenButton.disabled = !this.session;
    this.labelButton(this.linkButton, "插入内部链接", "内部链接");
    this.linkButton.hidden = this.reading;
    this.linkButton.disabled = !this.ready || !this.textSelected || this.running;
    this.labelButton(this.inspectorButton, this.inspectorCollapsed ? "展开元素属性" : "收起元素属性");
    this.inspectorButton.hidden = this.reading;
    this.inspectorButton.setAttribute("aria-pressed", String(!this.inspectorCollapsed));
    this.propertiesButton.disabled = this.running || !this.session;
    this.chaptersButton.disabled = !this.session;
    this.modeButton.disabled = this.running || !this.session;
    this.historyGroup.hidden = this.reading;
    this.undoButton.disabled = !this.session?.canUndo || this.running;
    this.redoButton.disabled = !this.session?.canRedo || this.running;
    this.saveButton.hidden = this.reading && !this.session?.dirty;
    this.saveButton.disabled = this.running || !this.session || this.changedOnDisk;
    this.copyButton.hidden = !this.changedOnDisk || !this.session?.dirty;
    this.copyButton.disabled = this.running;
    this.reloadButton.hidden = !this.changedOnDisk || !!this.session?.dirty;
    this.reloadButton.disabled = this.running;
    this.status.dataset.state = this.changedOnDisk ? "conflict" : this.session?.dirty ? "dirty" : mode;
    this.status.setText(this.changedOnDisk ? this.t("磁盘文件已更新")
      : this.session?.dirty ? this.t("有未保存的更改")
      : this.session && !this.reading ? this.t(this.ready ? "编辑" : "正在载入画布") : "");
    this.shortcut.hidden = this.reading || this.changedOnDisk;
    this.inspector.hidden = this.reading || this.inspectorCollapsed;
  }

  private setMessage(message: () => string): void {
    this.currentMessage = message;
    this.renderMessage();
  }

  private renderMessage(): void {
    const text = this.currentMessage();
    this.message.setText(text);
    this.message.hidden = !text;
  }

  private report(prefix: Message, error: unknown): void {
    this.setMessage(() => this.t(prefix) + ": " + (error instanceof Error ? error.message : String(error)));
  }

  private async checkDisk(): Promise<void> {
    const file = this.activeFile;
    const session = this.session;
    if (!file || !session) return;
    try {
      const current = await this.app.vault.read(file);
      if (this.session === session && current !== session.source && !this.running) {
        this.changedOnDisk = true;
        this.updateToolbar();
      }
    } catch (error) {
      this.report("无法检查磁盘版本", error);
    }
  }

  private async reload(): Promise<void> {
    const file = this.activeFile;
    if (!file || this.running) return;
    await this.flush();
    if (this.session?.dirty || file !== this.activeFile) return;
    try {
      const html = await this.app.vault.read(file);
      if (file !== this.activeFile || this.session?.dirty) return;
      this.session = new DocumentSession(html);
      this.changedOnDisk = false;
      this.setMessage(() => "");
      await this.render();
    } catch (error) { this.report("读取磁盘版本失败", error); }
  }

  private async toggleMode(): Promise<void> {
    if (this.running || !this.session) return;
    await this.flush();
    if (!this.session) return;
    this.reading = !this.reading;
    await this.render();
  }

  private async toggleFullscreen(): Promise<void> {
    const doc = this.stage.ownerDocument;
    try {
      if (doc.fullscreenElement === this.stage) await doc.exitFullscreen();
      else await this.stage.requestFullscreen();
    } catch {
      new Notice(this.t("无法切换全屏阅读"));
    }
  }

  private async step(forward: boolean): Promise<void> {
    if (this.running || this.reading) return;
    await this.flush();
    if (forward) this.session?.redo();
    else this.session?.undo();
    await this.render(this.inspectorPanel.nodeId);
  }

  private async save(): Promise<void> {
    await this.saveDocument(false);
  }

  private async saveCopy(): Promise<void> {
    await this.saveDocument(true);
  }

  private async saveDocument(copy: boolean): Promise<void> {
    const file = this.activeFile;
    const session = this.session;
    if (this.running || !file || !session) return;
    this.running = true;
    try {
      await this.flush();
      if (this.session !== session) return;
      if (!session.dirty) {
        new Notice(this.t("没有需要保存的改动"));
        return;
      }
      this.updateToolbar();
      const snapshot = session.snapshot();
      const vault = this.app.vault;
      if (!copy) {
        await vault.process(file, (current) => {
          if (current !== snapshot.expected) throw new FileChanged();
          return snapshot.html;
        });
        session.markSaved(snapshot.html, snapshot.working);
        this.changedOnDisk = false;
        const confirmation = () => this.t("保存成功 · {0}", file.name);
        this.setMessage(confirmation);
        new Notice(confirmation());
      } else {
        const folder = file.parent?.path;
        const prefix = folder && folder !== "/" ? folder + "/" : "";
        let suffix = "";
        const name = file.basename + " - HTMLeditor+ " + this.t("编辑副本");
        for (let index = 2; vault.getAbstractFileByPath(prefix + name + suffix + "." + file.extension); index++) {
          suffix = " " + index;
        }
        const saved = await vault.create(prefix + name + suffix + "." + file.extension, snapshot.html);
        const confirmation = () => this.t("编辑副本已保存 · {0}", saved.name);
        this.setMessage(confirmation);
        new Notice(confirmation());
      }
    } catch (error) {
      if (error instanceof FileChanged) {
        this.changedOnDisk = true;
        this.setMessage(() => this.t("磁盘文件已被修改。可以把当前更改另存为副本。"));
      } else {
        this.report("保存失败", error);
      }
    } finally {
      this.running = false;
      this.updateToolbar();
      void this.checkDisk();
    }
  }

  private closeFrame(): void {
    this.finishFlush?.();
    if (this.timeout !== undefined) window.clearTimeout(this.timeout);
    this.port?.close();
    this.port = null;
    this.navigationPort?.close();
    this.navigationPort = null;
    this.readerTools?.connect(null);
    this.frame?.remove();
    this.frame = null;
    this.canvas = null;
    this.waitingForSource = false;
    this.ready = false;
    this.textSelected = false;
    this.restoreNodeId = undefined;
    this.refreshAfterCommand = false;
  }

  private async render(restoreNodeId?: string): Promise<void> {
    const file = this.activeFile;
    const session = this.session;
    if (!file || !session) return;
    const version = ++this.renderId;
    const editing = !this.reading;
    this.closeFrame();
    this.restoreNodeId = restoreNodeId;
    this.stageContent.empty();
    const loading = this.stageContent.createDiv({ cls: "ss-html-loading", text: this.t("正在载入 HTML…") });
    this.details.empty();
    this.details.hidden = true;
    this.inspectorPanel.setSelection(null);
    this.updateToolbar();
    try {
      const prepared = await prepareCanvasDocument(session.working, file.path, this.resources, editing);
      if (version !== this.renderId) return;
      this.canvas = prepared;
      const frame = this.stage.ownerDocument.createElement("iframe");
      frame.title = this.t("HTML 画布");
      frame.referrerPolicy = "no-referrer";
      if (prepared.nestedSrcdoc) {
        // A data: document remains isolated from Obsidian even with
        // allow-same-origin. Its own about:srcdoc children can share its origin.
        this.waitingForSource = true;
        frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
        frame.src = EMBEDDED_CANVAS_URL;
      } else {
        frame.setAttribute("sandbox", "allow-scripts");
        frame.srcdoc = prepared.html;
      }
      this.frame = frame;
      this.stageContent.appendChild(frame);
      loading.remove();
      if (prepared.legacyDynamicText && !editing) {
        new Notice(this.t("此文件有旧版动态文字改动，无法安全定位。请在需要修改的页面重新编辑并保存。"));
      }
      if (prepared.issues.length) {
        this.details.hidden = false;
        this.details.createEl("summary", { text: this.t("有资源未载入（{0}）", prepared.issues.length) });
        const list = this.details.createEl("ul");
        for (const issue of prepared.issues) list.createEl("li", { text: issue });
      }
      if (editing || prepared.nestedSrcdoc) this.timeout = window.setTimeout(() => {
        if (version !== this.renderId) return;
        if (this.waitingForSource) this.setMessage(() => this.t("内嵌演示画布未能加载。"));
        else if (editing && !this.ready) this.setMessage(() => this.t("编辑画布未就绪，可以返回阅读后重试。"));
      }, 8000);
    } catch (error) {
      if (version === this.renderId) {
        loading.remove();
        this.report("载入画布失败", error);
      }
    }
  }

  private readonly connectFrame = (event: MessageEvent): void => {
    if (!this.frame || event.source !== this.frame.contentWindow || event.origin !== "null") return;
    const port = event.ports[0];
    if (!port) return;
    if (event.data?.source === EMBEDDED_CANVAS_REQUEST && this.waitingForSource && this.canvas) {
      this.waitingForSource = false;
      port.postMessage(this.canvas.html);
      port.close();
      return;
    }
    if (!this.navigationPort && !this.waitingForSource && event.data?.source === "html-editor-plus-navigation") {
      this.navigationPort = port;
      if (this.reading) this.readerTools.connect(port);
      this.findButton.disabled = !this.reading;
      port.onmessage = ({ data }) => {
        if (this.reading) this.readerTools.receive(data);
        if (typeof data?.href === "string" && data.href.length <= 4096 && typeof data.newTab === "boolean") {
          void this.followLink(data.href, data.newTab);
        }
      };
      if (this.fragment) port.postMessage(this.fragment);
      return;
    }
    if (this.reading || this.port || this.waitingForSource || event.data?.source !== "sierrastudio-editor-port") return;
    this.port = port;
    this.port.onmessage = (message: MessageEvent<FrameMessage>) => this.receive(message.data);
  };

  private jumpToChapter(fragment: string): void {
    this.fragment = fragment;
    if (fragment) this.navigationPort?.postMessage(fragment);
  }

  private async followLink(href: string, newTab: boolean): Promise<void> {
    const source = this.activeFile;
    const target = source && localDocumentLink(href, source.path, this.canvas?.baseHref);
    const file = target && this.app.vault.getFileByPath(target.path);
    if (!target || !file) {
      new Notice(this.t("未找到链接目标：{0}", href));
      return;
    }
    if (source === file && !newTab) this.jumpToChapter(target.fragment);
    else {
      if (this.stage.ownerDocument.fullscreenElement === this.stage) await this.toggleFullscreen();
      await this.openLink(file, target.fragment, newTab ? this.app.workspace.getLeaf("tab") : this.leaf);
    }
  }

  private async openInternalLink(): Promise<void> {
    const source = this.activeFile;
    const session = this.session;
    const port = this.port;
    if (!source || !session || !port || this.reading) return;
    await this.flush();
    if (this.session !== session || this.port !== port) return;
    const current = (): boolean => this.session === session && this.port === port && !this.reading;
    new LinkFileModal(this.app, this.t, (file, section) => {
      if (current()) void this.insertInternalLink(source, file, section, current);
    }, (file) => file === source ? session.working : undefined).open();
  }

  private async insertInternalLink(source: TFile, target: TFile, section: HtmlAnchor | undefined, current: () => boolean): Promise<void> {
    try {
      const href = makeDocumentHref(target.path, source.path, section?.id, this.canvas?.baseHref);
      if (!href) { new Notice(this.t("该文档的 base href 无法解析为库内路径")); return; }
      if (target !== source && section?.generated) {
        await this.app.vault.process(target, (html) => {
          const updated = addHeadingAnchors(html, section.id);
          if (updated === html && !readHtmlKnowledge(html).anchors.some((anchor) => anchor.id === section.id && !anchor.generated)) {
            throw new Error(this.t("目标章节已变化，请重新选择"));
          }
          return updated;
        });
      }
      if (current()) this.send({ action: "insert-internal-link", href });
    } catch (error) { this.report("无法应用编辑", error); }
  }

  private async openChapters(): Promise<void> {
    await this.flush();
    const file = this.activeFile;
    if (!file || !this.session) return;
    const { anchors } = readHtmlKnowledge(this.session.working);
    const savedIds = new Set(readHtmlKnowledge(this.session.source).anchors.map(({ id }) => id));
    new ChaptersModal(this.app, this.t, anchors, (id) => this.jumpToChapter(encodeURIComponent(id)), (id) => {
      const link = this.app.fileManager.generateMarkdownLink(file, "", "#" + encodeURIComponent(id));
      void navigator.clipboard.writeText(link).then(() => new Notice(this.t("章节链接已复制")),
        () => new Notice(this.t("无法复制章节链接")));
    }, (id) => {
      if (!savedIds.has(id)) { new Notice(this.t("请先保存片段所在的 HTML。")); return; }
      void navigator.clipboard.writeText(htmlEmbedMarkdown("/" + file.path, id))
        .then(() => new Notice(this.t("嵌入块已复制，可粘贴到 Markdown。")), () => new Notice(this.t("无法复制嵌入块。")));
    }).open();
  }

  async openProperties(): Promise<void> {
    const session = this.session;
    const file = this.activeFile;
    if (!session || !file) return;
    await this.flush();
    if (this.session !== session || this.running) return;
    if (session.dirty) { new Notice(this.t("请先保存当前画布中的更改，再编辑文件属性。")); return; }
    if (this.changedOnDisk) { new Notice(this.t("磁盘文件已更新，请重新读取后再编辑属性。")); return; }
    const { properties, invalid } = readHtmlProperties(session.source);
    if (invalid) { new Notice(this.t("内嵌属性格式有误，请在原文件中校正 JSON 后重试。")); return; }
    new PropertiesModal(this.app, this.t, properties, (next) => this.saveProperties(file, session, next)).open();
  }

  private async saveProperties(file: TFile, session: DocumentSession, properties: HtmlProperties): Promise<boolean> {
    if (this.running || this.session !== session || session.dirty) return false;
    this.running = true;
    this.updateToolbar();
    try {
      const source = writeHtmlProperties(session.source, properties);
      const working = writeHtmlProperties(session.working, properties);
      if (source === null || working === null) {
        new Notice(this.t("内嵌属性格式有误，请在原文件中校正 JSON 后重试。"));
        return false;
      }
      if (source === session.source) return true;
      await this.app.vault.process(file, (current) => {
        if (current !== session.source) throw new FileChanged();
        return source;
      });
      if (this.session === session) {
        this.session = new DocumentSession(source, working);
        this.changedOnDisk = false;
        this.setMessage(() => this.t("HTML 属性已保存"));
        await this.render(this.inspectorPanel.nodeId);
      }
      new Notice(this.t("HTML 属性已保存"));
      return true;
    } catch (error) {
      if (error instanceof FileChanged) {
        this.changedOnDisk = true;
        new Notice(this.t("磁盘文件已更新，请重新读取后再编辑属性。"));
      } else this.report("保存失败", error);
      return false;
    } finally {
      this.running = false;
      this.updateToolbar();
      void this.checkDisk();
    }
  }

  private receive(message: FrameMessage): void {
    if (message?.source !== "html-studio-agent" || !this.session || this.reading) return;
    switch (message.type) {
      case "ready":
        this.ready = true;
        if (this.restoreNodeId) {
          this.send({ action: "locate-node", nodeId: this.restoreNodeId });
          this.restoreNodeId = undefined;
        }
        this.updateToolbar();
        break;
      case "flushed":
        this.finishFlush?.();
        break;
      case "save-request":
        void this.save();
        break;
      case "selection":
        this.inspectorPanel.setSelection(message.selection);
        this.textSelected = Boolean(message.selection.hasTextSelection);
        this.linkButton.disabled = !this.ready || !this.textSelected || this.running;
        break;
      case "command": {
        const safe = CommandPayloadSchema.safeParse(this.canvas?.restoreAuthorUrls(message.payload));
        if (!safe.success) return;
        try {
          this.session.apply(safe.data);
          this.updateToolbar();
          if (this.refreshAfterCommand && safe.data.type === "attribute.set") {
            this.refreshAfterCommand = false;
            void this.render();
          }
        } catch (error) {
          this.report("无法应用编辑", error);
          void this.render();
        }
        break;
      }
      case "history-request":
        void this.step(message.direction === "redo");
        break;
      case "notice":
        new Notice(translateRuntimeNotice(message.message, this.t));
        break;
    }
  }

  private send(payload: HostToEditorPayload): void {
    this.frame?.contentWindow?.postMessage({ source: "html-studio-host", ...payload }, "*");
  }

  private flush(): Promise<void> {
    const port = this.port;
    if (!port || !this.ready) return Promise.resolve();
    if (this.flushPending) return this.flushPending;
    this.flushPending = new Promise((resolve) => {
      const timer = window.setTimeout(() => finish(), 500);
      const finish = (): void => {
        window.clearTimeout(timer);
        this.finishFlush = null;
        this.flushPending = null;
        resolve();
      };
      this.finishFlush = finish;
      port.postMessage("flush");
    });
    return this.flushPending;
  }

  private async openTable(tableId: string): Promise<void> {
    const session = this.session;
    if (!session) return;
    await this.flush();
    if (session !== this.session) return;
    const rows = readHtmlTable(session.working, tableId, this.t);
    if (!rows?.some((row) => row.some((cell) => !cell.readOnly))) {
      new Notice(this.t("这个表格的内容由页面脚本生成，或没有可保存的文本单元格。"));
      return;
    }
    new DataGridModal(this.app, this.t, this.t("编辑 HTML 表格"), rows, async (changes) => {
      if (session !== this.session) return false;
      try {
        const command = editHtmlTable(session.working, tableId, rows, changes, this.t);
        session.apply(command);
        this.updateToolbar();
        this.setMessage(() => this.t("表格数据已应用"));
        if (command.html.length > 0) await this.render(this.inspectorPanel.nodeId);
        else this.send({ action: "apply-command", payload: command });
        return true;
      } catch (error) {
        new Notice(error instanceof Error ? error.message : String(error));
        return false;
      }
    }).open();
  }
}
