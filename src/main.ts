import { inflateSync } from "fflate";
import { base64ToArrayBuffer, FuzzySuggestModal, getLanguage, Notice, Plugin, PluginSettingTab, Setting, TFile, type App, type Menu, type WorkspaceLeaf } from "obsidian";
import runtimeAssets from "html-editor-plus-runtime";
import { HtmlEditorView, VIEW_TYPE } from "./editor-view";
import type { DocumentSession } from "./document-session";
import type { FileResources } from "./canvas-document";
import { languageOptions, resolveLanguage, translator, type LanguagePreference, type Translate } from "./i18n";
import { HtmlKnowledgeIndex, isKnowledgeFile } from "./knowledge-index";
import { HtmlSearchModal, PropertiesModal } from "./knowledge-modals";
import { BasesProperties } from "./bases-properties";
import { readHtmlProperties, writeHtmlProperties } from "./html-knowledge";
import { HTML_BASES_VIEW, registerHtmlBasesView } from "./knowledge-bases-view";
import { KNOWLEDGE_VIEW, KnowledgeView } from "./knowledge-view";
import { KNOWLEDGE_GRAPH, KnowledgeGraph } from "./knowledge-graph";
import { registerHtmlEmbeds } from "./html-embed-view";

const extensions = new Set(["html", "htm"]);
const commands = ["import-html", "open-html", "search-html-content", "open-knowledge", "create-html-library", "open-knowledge-graph"] as const;

function isHtml(file: unknown): file is TFile {
  return file instanceof TFile && extensions.has(file.extension.toLowerCase());
}

class HtmlPicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, t: Translate, private readonly openFile: (file: TFile) => void) {
    super(app);
    this.setPlaceholder(t("搜索库里的 HTML 文件"));
  }

  getItems(): TFile[] { return this.app.vault.getFiles().filter(isHtml); }
  getItemText(file: TFile): string { return file.path; }
  onChooseItem(file: TFile): void { this.openFile(file); }
}

export default class HtmlEditorPlusPlugin extends Plugin {
  private readonly drafts = new WeakMap<TFile, DocumentSession>();
  private readonly vendorReads = new Map<string, Uint8Array>();
  private settingsWrite = Promise.resolve();
  private readonly knowledge = new HtmlKnowledgeIndex(this.app.vault, this.app.metadataCache, () => this.updateHtmlLinks, (file) => {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof HtmlEditorView) void leaf.view.refreshAfterLinkUpdate(file);
    }
  });
  private readonly bases = new BasesProperties(() => this.useBasesProperties);
  updateHtmlLinks = true;
  useBasesProperties = false;
  private preference: LanguagePreference = "system";
  private t: Translate = translator("en");
  private ribbon: HTMLElement | undefined;
  private knowledgeRibbon: HTMLElement | undefined;
  private hasBasesView = false;

  readonly translate: Translate = (key, ...values) => this.t(key, ...values);
  get languagePreference(): LanguagePreference { return this.preference; }

  async onload(): Promise<void> {
    const stored = await this.loadData();
    this.preference = stored?.language === "zh" || stored?.language === "en" ? stored.language : "system";
    this.updateHtmlLinks = stored?.updateHtmlLinks !== false;
    this.useBasesProperties = stored?.useBasesProperties === true;
    this.setTranslator();
    this.registerView(VIEW_TYPE, (leaf) => new HtmlEditorView(leaf, this.resources(), this.drafts, this,
      (file, fragment, destination) => this.openFile(file, fragment, destination)));
    registerHtmlEmbeds(this, this.resources(), this.translate, (file, fragment) => this.openFile(file, fragment));
    this.registerView(KNOWLEDGE_VIEW, (leaf) => new KnowledgeView(leaf, this.knowledge, this.translate,
      ({ file, fragment }) => { void this.openFile(file, fragment); }, (file) => { void this.openKnowledgeGraph(file); }));
    this.registerView(KNOWLEDGE_GRAPH, (leaf) => new KnowledgeGraph(leaf, this.knowledge, this.translate,
      (file) => { void this.openFile(file); }));
    this.hasBasesView = registerHtmlBasesView(this, this.translate, this.knowledge,
      (file) => { void this.openFile(file); }, (file) => { void this.editLibraryProperties(file); });
    this.app.workspace.onLayoutReady(() => {
      this.addChild(this.knowledge);
      this.addChild(this.bases);
    });
    const conflicts: string[] = [];
    for (const extension of extensions) {
      try {
        this.registerExtensions([extension], VIEW_TYPE);
      } catch (error) {
        conflicts.push("." + extension);
        console.info("HTMLeditor+: ." + extension + " is already associated with another view", error);
      }
    }
    if (conflicts.length) {
      this.app.workspace.onLayoutReady(() => new Notice(this.t(
        "{0} 已由另一个查看器接管。停用该查看器并重载 Obsidian 后，HTMLeditor+ 即可默认打开。",
        conflicts.join(", ")
      )));
    }
    this.ribbon = this.addRibbonIcon("file-up", this.t("导入 HTML 到 HTMLeditor+"), (event) => {
      const target = event.currentTarget as HTMLElement | null;
      this.chooseImport(target?.ownerDocument ?? document);
    });
    this.knowledgeRibbon = this.addRibbonIcon("library", this.t("HTML 知识管理"), () => { void this.openKnowledge(); });
    this.registerCommands();
    this.addSettingTab(new LanguageSettings(this.app, this));
    this.registerEvent(this.app.workspace.on("file-menu", (menu: Menu, file) => {
      if (isHtml(file)) menu.addItem((item) => item.setTitle(this.t("在 HTMLeditor+ 中打开"))
        .setIcon("file-code").onClick(() => this.openFile(file)));
      if (isKnowledgeFile(file)) menu.addItem((item) => item.setTitle(this.t("查看关联链接"))
        .setIcon("links-coming-in").onClick(() => this.openKnowledge(file)));
    }));
  }

  async changeLanguage(preference: LanguagePreference): Promise<void> {
    if (preference === this.preference) return;
    try {
      await this.saveSettings({ language: preference });
      this.setTranslator();
      this.ribbon?.setAttribute("aria-label", this.t("导入 HTML 到 HTMLeditor+"));
      this.knowledgeRibbon?.setAttribute("aria-label", this.t("HTML 知识管理"));
      for (const id of commands) this.removeCommand(id);
      this.registerCommands();
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        if (leaf.view instanceof HtmlEditorView) leaf.view.refreshLanguage();
      }
      for (const leaf of this.app.workspace.getLeavesOfType(KNOWLEDGE_VIEW)) {
        if (leaf.view instanceof KnowledgeView) leaf.view.refreshLanguage();
      }
      this.knowledge.notify();
    } catch (error) {
      new Notice(this.t("语言设置保存失败：{0}", error instanceof Error ? error.message : String(error)));
    }
  }

  async changeKnowledgeSettings(key: "updateHtmlLinks" | "useBasesProperties", value: boolean): Promise<void> {
    try { await this.saveSettings({ [key]: value }); }
    catch (error) { new Notice(this.t("设置保存失败：{0}", error instanceof Error ? error.message : String(error))); }
  }

  private saveSettings(changes: { language?: LanguagePreference; updateHtmlLinks?: boolean; useBasesProperties?: boolean }): Promise<void> {
    const save = this.settingsWrite.then(async () => {
      const settings = { language: this.preference, updateHtmlLinks: this.updateHtmlLinks,
        useBasesProperties: this.useBasesProperties, ...changes };
      await this.saveData(settings);
      this.preference = settings.language;
      this.updateHtmlLinks = settings.updateHtmlLinks;
      this.useBasesProperties = settings.useBasesProperties;
      this.bases.sync();
    });
    this.settingsWrite = save.catch(() => {});
    return save;
  }

  private setTranslator(): void {
    const obsidian = typeof getLanguage === "function" ? getLanguage() : navigator.language;
    this.t = translator(resolveLanguage(this.preference, obsidian));
  }

  private registerCommands(): void {
    this.addCommand({
      id: commands[0], name: this.t("导入 HTML 文件"), callback: () => this.chooseImport(document)
    });
    this.addCommand({
      id: commands[1], name: this.t("打开 HTML 文件"),
      callback: () => new HtmlPicker(this.app, this.translate, (file) => { void this.openFile(file); }).open()
    });
    this.addCommand({
      id: commands[2], name: this.t("搜索 HTML 内容"), callback: async () => {
        await this.knowledge.whenReady();
        new HtmlSearchModal(this.app, this.translate, this.knowledge, ({ file, anchor }) => {
          void this.openFile(file, anchor ? encodeURIComponent(anchor) : "");
        }).open();
      }
    });
    this.addCommand({ id: commands[3], name: this.t("HTML 知识管理"), callback: () => this.openKnowledge() });
    if (this.hasBasesView) {
      this.addCommand({ id: commands[4], name: this.t("新建 HTML 资料库"), callback: () => this.createLibrary() });
    }
    this.addCommand({ id: commands[5], name: this.t("HTML 关联图谱"), checkCallback: (checking) => {
      const file = this.app.workspace.getActiveFile();
      if (!isKnowledgeFile(file)) return false;
      if (!checking) void this.openKnowledgeGraph(file);
      return true;
    } });
  }

  private async openKnowledge(linksFor?: TFile): Promise<void> {
    let leaf = this.app.workspace.getLeavesOfType(KNOWLEDGE_VIEW)[0];
    if (!leaf) {
      leaf = this.app.workspace.getRightLeaf(false) ?? undefined;
      if (!leaf) return;
      await leaf.setViewState({ type: KNOWLEDGE_VIEW });
    }
    if (linksFor && leaf.view instanceof KnowledgeView) leaf.view.showLinks(linksFor);
    await this.app.workspace.revealLeaf(leaf);
  }

  private async openKnowledgeGraph(file: TFile): Promise<void> {
    const workspace = this.app.workspace;
    const leaf = workspace.getLeavesOfType(KNOWLEDGE_GRAPH)[0] ?? workspace.getLeaf("tab");
    await leaf.setViewState({ type: KNOWLEDGE_GRAPH, active: true, state: { path: file.path } });
    await workspace.revealLeaf(leaf);
  }

  private async createLibrary(): Promise<void> {
    const vault = this.app.vault;
    const title = this.t("HTML 资料库");
    let path = title + ".base";
    const content = [
      "filters:", "  or:", '    - file.ext == "html"', '    - file.ext == "htm"',
      "views:", `  - type: ${HTML_BASES_VIEW}`, `    name: ${JSON.stringify(title)}`, ""
    ].join("\n");
    try {
      for (let index = 2; await vault.adapter.exists(path); index++) path = `${title} ${index}.base`;
      await this.app.workspace.getLeaf("tab").openFile(await vault.create(path, content), { active: true });
    }
    catch (error) { new Notice(this.t("无法创建 HTML 资料库：{0}", error instanceof Error ? error.message : String(error))); }
  }

  private async editLibraryProperties(file: TFile): Promise<void> {
    const view = this.app.workspace.getLeavesOfType(VIEW_TYPE)
      .map((leaf) => leaf.view).find((candidate) => candidate instanceof HtmlEditorView && candidate.file === file);
    if (view instanceof HtmlEditorView) { await view.openProperties(); return; }
    if (this.drafts.get(file)?.dirty) { new Notice(this.t("请先保存当前画布中的更改，再编辑文件属性。")); return; }
    try {
      const source = await this.app.vault.read(file);
      const { properties, invalid } = readHtmlProperties(source);
      if (invalid) { new Notice(this.t("内嵌属性格式有误，请在原文件中校正 JSON 后重试。")); return; }
      new PropertiesModal(this.app, this.translate, properties, async (next) => {
        const updated = writeHtmlProperties(source, next);
        if (updated === null) return false;
        if (updated === source) return true;
        try {
          await this.app.vault.process(file, (current) => {
            if (current !== source) throw new Error(this.t("磁盘文件已更新，请重新读取后再编辑属性。"));
            if (this.drafts.get(file)?.dirty) throw new Error(this.t("请先保存当前画布中的更改，再编辑文件属性。"));
            return updated;
          });
          new Notice(this.t("HTML 属性已保存"));
          return true;
        } catch (error) {
          new Notice(this.t("保存失败：{0}", error instanceof Error ? error.message : String(error)));
          return false;
        }
      }).open();
    } catch (error) {
      new Notice(this.t("读取 HTML 失败：{0}", error instanceof Error ? error.message : String(error)));
    }
  }

  private chooseImport(owner: Document): void {
    const input = owner.createElement("input");
    input.type = "file";
    input.accept = ".html,.htm";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (file) void this.importHtml(file);
    }, { once: true });
    input.click();
  }

  private async importHtml(source: File): Promise<void> {
    if (!/\.(html|htm)$/i.test(source.name)) {
      new Notice(this.t("请选择 .html 或 .htm 文件。"));
      return;
    }
    try {
      const contents = await source.arrayBuffer();
      const path = await this.app.fileManager.getAvailablePathForAttachment(source.name);
      await this.openFile(await this.app.vault.createBinary(path, contents));
    } catch (error) {
      new Notice(this.t("导入 HTML 失败：{0}", error instanceof Error ? error.message : String(error)));
    }
  }

  private async openFile(file: TFile, fragment = "", destination?: WorkspaceLeaf): Promise<void> {
    try {
      const workspace = this.app.workspace;
      if (!isHtml(file)) {
        let heading = fragment;
        try { heading = decodeURIComponent(fragment); } catch { /* keep a literal Markdown heading */ }
        const leaf = destination ?? workspace.getLeaf("tab");
        await leaf.openFile(file, { active: true, eState: { subpath: heading ? "#" + heading : "" } });
        return;
      }
      const eState = { subpath: fragment ? "#" + fragment : "" };
      const existing = destination ?? workspace.getLeavesOfType(VIEW_TYPE)
        .find((leaf) => leaf.getViewState().state?.file === file.path);
      const leaf = existing ?? workspace.getLeaf("tab");
      await leaf.setViewState({ type: VIEW_TYPE, active: true, state: { file: file.path } }, eState);
      await workspace.revealLeaf(leaf);
    } catch (error) {
      new Notice(this.t("无法打开 HTML：{0}", error instanceof Error ? error.message : String(error)));
    }
  }

  private resources(): FileResources {
    const vault = this.app.vault;
    const installed = this.manifest.dir ?? vault.configDir + "/plugins/" + this.manifest.id;
    return {
      read: async (path, limit) => {
        const file = vault.getFileByPath(path);
        if (!file || file.stat.size > limit) return null;
        try {
          const bytes = new Uint8Array(await vault.readBinary(file));
          return bytes.length <= limit ? bytes : null;
        } catch { return null; }
      },
      vendor: async (name) => {
        let bytes = this.vendorReads.get(name);
        if (bytes) return bytes;
        if (Object.hasOwn(runtimeAssets, name)) {
          const compressed = base64ToArrayBuffer(runtimeAssets[name]!);
          bytes = inflateSync(new Uint8Array(compressed));
        } else if (/^highcharts(?:-more|-exporting|-export-data|-accessibility)?\.min\.js$/.test(name)) {
          // Preserve libraries that users already installed alongside older builds.
          try { bytes = new Uint8Array(await vault.adapter.readBinary(installed + "/runtime/" + name)); }
          catch { return null; }
        } else {
          return null;
        }
        this.vendorReads.set(name, bytes);
        return bytes;
      }
    };
  }
}

class LanguageSettings extends PluginSettingTab {
  constructor(app: App, private readonly editor: HtmlEditorPlusPlugin) { super(app, editor); }

  display(): void {
    this.containerEl.empty();
    const t = this.editor.translate;
    new Setting(this.containerEl).setName(t("界面")).setHeading();
    new Setting(this.containerEl).setName(t("界面语言")).setDesc(t("选择插件显示语言。")).addDropdown((dropdown) => {
      for (const [value, label] of languageOptions(t)) dropdown.addOption(value, label);
      dropdown.setValue(this.editor.languagePreference);
      dropdown.onChange(async (value) => {
        await this.editor.changeLanguage(value as LanguagePreference);
        this.display();
      });
    });
    new Setting(this.containerEl).setName(t("文件和索引")).setHeading();
    new Setting(this.containerEl).setName(t("自动更新 HTML 链接"))
      .setDesc(t("在 Obsidian 中改名或移动文件时，更新 HTML 中指向该文件的链接。"))
      .addToggle((toggle) => toggle.setValue(this.editor.updateHtmlLinks).onChange(async (value) => {
        await this.editor.changeKnowledgeSettings("updateHtmlLinks", value);
        toggle.setValue(this.editor.updateHtmlLinks);
      }));
    new Setting(this.containerEl).setName(t("在 Bases 筛选和公式中使用 HTML 属性"))
      .setDesc(t("可选。需要 Advanced Metadata Cache 的 Non-Markdown 模块。"))
      .addToggle((toggle) => toggle.setValue(this.editor.useBasesProperties).onChange(async (value) => {
        await this.editor.changeKnowledgeSettings("useBasesProperties", value);
        toggle.setValue(this.editor.useBasesProperties);
      }));
  }
}
