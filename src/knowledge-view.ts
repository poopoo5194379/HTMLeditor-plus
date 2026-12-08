import { ItemView, setIcon, type TFile, type WorkspaceLeaf } from "obsidian";
import { isHtmlPath } from "./html-knowledge";
import type { Translate } from "./i18n";
import { HtmlKnowledgeIndex, isKnowledgeFile, type FileReference, type KnowledgeScope } from "./knowledge-index";

export const KNOWLEDGE_VIEW = "htmleditor-plus-knowledge";
const modes = { search: "搜索", tags: "标签", links: "链接" } as const;
const scopes = { all: "HTML 和 Markdown", html: "仅 HTML", markdown: "仅 Markdown" } as const;

export class KnowledgeView extends ItemView {
  private mode: keyof typeof modes = "search";
  private fileScope: KnowledgeScope = "all";
  private file: TFile | null = null;
  private query = "";
  private searchInput?: HTMLInputElement;
  private scopeControl?: HTMLSelectElement;
  private pane?: HTMLElement;
  private readonly modeButtons = new Map<keyof typeof modes, HTMLButtonElement>();
  private redraw?: number;

  constructor(leaf: WorkspaceLeaf, private readonly index: HtmlKnowledgeIndex, private readonly t: Translate,
    private readonly openRef: (reference: FileReference) => void, private readonly openGraph: (file: TFile) => void) { super(leaf); }

  getViewType(): string { return KNOWLEDGE_VIEW; }
  getDisplayText(): string { return this.t("HTML 知识管理"); }
  getIcon(): string { return "library"; }

  async onOpen(): Promise<void> {
    this.index.startMarkdown();
    this.contentEl.addClass("ss-html-knowledge");
    const active = this.app.workspace.getActiveFile();
    if (isKnowledgeFile(active)) this.file = active;
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (isKnowledgeFile(file)) this.followFile(file);
    }));
    this.register(this.index.subscribe(() => this.scheduleRender()));
    this.register(() => { if (this.redraw !== undefined) window.cancelAnimationFrame(this.redraw); });
    this.refreshLanguage();
  }

  followFile(file: TFile): void {
    this.file = file;
    if (this.mode === "links") this.scheduleRender();
  }

  showLinks(file: TFile): void { this.followFile(file); this.setMode("links"); }

  refreshLanguage(): void {
    this.contentEl.empty();
    this.modeButtons.clear();
    const controls = this.contentEl.createDiv({ cls: "ss-html-knowledge-controls" });
    const toolbar = controls.createDiv({ cls: "ss-html-knowledge-tabs" });
    for (const [mode, label] of Object.entries(modes) as [keyof typeof modes, (typeof modes)[keyof typeof modes]][]) {
      const button = toolbar.createEl("button", { text: this.t(label), attr: { type: "button" } });
      button.addEventListener("click", () => this.setMode(mode));
      this.modeButtons.set(mode, button);
    }
    this.searchInput = controls.createEl("input", { type: "search", value: this.query, placeholder: this.t("搜索正文、属性或 #标签"),
      attr: { "aria-label": this.t("搜索正文、属性或 #标签") } });
    this.searchInput.addEventListener("input", () => { this.query = this.searchInput!.value; this.scheduleRender(); });
    this.scopeControl = controls.createEl("select", { attr: { "aria-label": this.t("文件类型") } });
    for (const [scope, label] of Object.entries(scopes)) this.scopeControl.createEl("option", { value: scope, text: this.t(label) });
    this.scopeControl.value = this.fileScope;
    this.scopeControl.addEventListener("change", () => {
      this.fileScope = this.scopeControl!.value as KnowledgeScope;
      this.render();
    });
    this.pane = this.contentEl.createDiv({ cls: "ss-html-knowledge-results" });
    this.setMode(this.mode);
  }

  private setMode(mode: keyof typeof modes): void {
    this.mode = mode;
    for (const [key, button] of this.modeButtons) button.setAttribute("aria-pressed", String(key === mode));
    if (this.searchInput) this.searchInput.hidden = mode !== "search";
    if (this.scopeControl) this.scopeControl.hidden = mode === "links";
    this.render();
  }

  private scheduleRender(): void {
    if (this.redraw !== undefined) return;
    this.redraw = window.requestAnimationFrame(() => { this.redraw = undefined; this.render(); });
  }

  private render(): void {
    const pane = this.pane;
    if (!pane) return;
    pane.empty();
    if (this.mode === "search") {
      const results = this.index.search(this.query, this.fileScope);
      if (!results.length) this.empty(pane);
      for (const result of results.slice(0, 100)) {
        this.fileButton(pane, { file: result.file, fragment: result.anchor && encodeURIComponent(result.anchor) }, result.title,
          [result.file.path, result.chapter, result.excerpt].filter(Boolean).join(" · "));
      }
      if (results.length > 100) pane.createDiv({ cls: "ss-html-search-detail", text: this.t("共 {0} 条结果，请缩小搜索范围", results.length) });
    } else if (this.mode === "tags") {
      const tags = this.index.tags(this.fileScope);
      if (!tags.length) this.empty(pane);
      for (const { tag, count } of tags) {
        const row = pane.createEl("button", { cls: "ss-html-knowledge-tag", attr: { type: "button" } });
        row.createSpan({ text: "#" + tag });
        row.createSpan({ text: String(count), cls: "ss-html-search-detail" });
        row.addEventListener("click", () => {
          this.query = "#" + tag;
          if (this.searchInput) this.searchInput.value = this.query;
          this.setMode("search");
        });
      }
    } else if (this.file && this.app.vault.getFileByPath(this.file.path) === this.file) {
      const file = this.file;
      const summary = pane.createDiv({ cls: "ss-html-knowledge-link-summary" });
      summary.createEl("h4", { text: file.basename });
      const graph = summary.createEl("button", { text: this.t("查看图谱"), attr: { type: "button" } });
      graph.addEventListener("click", () => this.openGraph(file));
      for (const [label, refs] of [["反向链接", this.index.incoming(file)], ["出站链接", this.index.outgoing(file)]] as const) {
        pane.createEl("h5", { text: this.t(label) });
        if (!refs.length) this.empty(pane);
        for (const ref of refs) this.fileButton(pane, ref, ref.file.basename, ref.file.path + (ref.fragment ? "#" + ref.fragment : ""));
      }
    } else pane.createDiv({ text: this.t("打开 HTML 或 Markdown 文件查看链接"), cls: "ss-html-search-detail" });
  }

  private empty(parent: HTMLElement): void { parent.createDiv({ text: this.t("没有匹配的结果"), cls: "ss-html-search-detail" }); }

  private fileButton(parent: HTMLElement, reference: FileReference, label: string, detail: string): void {
    const row = parent.createEl("button", { cls: "ss-html-knowledge-file", attr: { type: "button" } });
    setIcon(row.createSpan({ cls: "ss-html-search-icon", attr: { "aria-hidden": "true" } }), isHtmlPath(reference.file.path) ? "file-code" : "file-text");
    const body = row.createDiv();
    body.createDiv({ text: label });
    body.createDiv({ text: detail, cls: "ss-html-search-detail" });
    row.addEventListener("click", () => this.openRef(reference));
  }
}
