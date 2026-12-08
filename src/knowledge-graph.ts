import { ItemView, setIcon, type TFile, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { isHtmlPath } from "./html-knowledge";
import type { Translate } from "./i18n";
import { isKnowledgeFile, type HtmlKnowledgeIndex } from "./knowledge-index";

export const KNOWLEDGE_GRAPH = "htmleditor-plus-graph";

export class KnowledgeGraph extends ItemView {
  private file: TFile | null = null;
  private redraw?: number;

  constructor(leaf: WorkspaceLeaf, private readonly index: HtmlKnowledgeIndex, private readonly t: Translate,
    private readonly openFile: (file: TFile) => void) { super(leaf); }

  getViewType(): string { return KNOWLEDGE_GRAPH; }
  getDisplayText(): string { return this.t("HTML 关联图谱"); }
  getIcon(): string { return "git-fork"; }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("ss-html-knowledge-graph");
    this.register(this.index.subscribe(() => {
      if (this.redraw !== undefined) return;
      this.redraw = window.requestAnimationFrame(() => { this.redraw = undefined; this.render(); });
    }));
    this.register(() => { if (this.redraw !== undefined) window.cancelAnimationFrame(this.redraw); });
    this.render();
  }

  getState(): Record<string, unknown> { return this.file ? { path: this.file.path } : {}; }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    const path = (state as { path?: unknown } | null)?.path;
    this.file = typeof path === "string" ? this.app.vault.getFileByPath(path) : null;
    this.render();
  }

  private render(): void {
    this.contentEl.empty();
    const file = this.file;
    if (!isKnowledgeFile(file) || this.app.vault.getFileByPath(file.path) !== file) {
      this.contentEl.createDiv({ text: this.t("打开 HTML 或 Markdown 文件查看链接"), cls: "ss-html-search-detail" });
      return;
    }

    const graph = this.contentEl.createDiv({ cls: "ss-html-graph-nodes" });
    const inbound = graph.createDiv({ cls: "ss-html-graph-column ss-html-graph-inbound" });
    const center = graph.createDiv({ cls: "ss-html-graph-center" });
    const outbound = graph.createDiv({ cls: "ss-html-graph-column ss-html-graph-outbound" });
    this.renderBranch(inbound, this.t("反向链接"), this.index.incoming(file).map(({ file: source }) => source));

    const active = center.createDiv({ cls: "ss-html-graph-current" });
    active.createDiv({ text: file.basename, cls: "ss-html-graph-name" });
    active.createDiv({ text: file.path, cls: "ss-html-search-detail" });
    const open = active.createEl("button", { text: this.t("打开文件"), attr: { type: "button" } });
    open.addEventListener("click", () => this.openFile(file));

    this.renderBranch(outbound, this.t("出站链接"), this.index.outgoing(file).map(({ file: target }) => target));
  }

  private renderBranch(column: HTMLElement, label: string, files: TFile[]): void {
    column.createEl("h4", { text: label });
    const neighbors = [...new Set(files)].sort((a, b) => a.path.localeCompare(b.path));
    if (!neighbors.length) column.createDiv({ cls: "ss-html-search-detail", text: this.t("没有匹配的结果") });
    for (const file of neighbors) {
      const node = column.createEl("button", { cls: "ss-html-graph-node", attr: { type: "button" } });
      const icon = node.createSpan({ cls: "ss-html-search-icon", attr: { "aria-hidden": "true" } });
      setIcon(icon, isHtmlPath(file.path) ? "file-code" : "file-text");
      const caption = node.createSpan();
      caption.createSpan({ text: file.basename, cls: "ss-html-graph-name" });
      caption.createSpan({ text: file.path, cls: "ss-html-search-detail" });
      node.addEventListener("click", () => {
        this.file = file;
        this.render();
        void this.app.workspace.requestSaveLayout();
        this.contentEl.querySelector<HTMLButtonElement>(".ss-html-graph-current button")?.focus();
      });
    }
  }
}
