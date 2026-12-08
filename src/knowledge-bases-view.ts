import { BasesView, requireApiVersion, type Plugin, type QueryController, type TFile } from "obsidian";
import { isHtmlPath } from "./html-knowledge";
import type { Translate } from "./i18n";
import type { HtmlKnowledgeIndex } from "./knowledge-index";

export const HTML_BASES_VIEW = "htmleditor-plus-properties";

export function registerHtmlBasesView(plugin: Plugin, t: Translate, index: HtmlKnowledgeIndex,
  openFile: (file: TFile) => void, editFile: (file: TFile) => void): boolean {
  // Older supported Obsidian releases may not provide the Bases runtime.
  if (!requireApiVersion("1.10.0") || typeof BasesView !== "function" || typeof plugin.registerBasesView !== "function") return false;

  class HtmlBasesView extends BasesView {
    readonly type = HTML_BASES_VIEW;
    private redraw?: number;

    constructor(controller: QueryController, private readonly root: HTMLElement) { super(controller); }

    onload(): void {
      this.register(index.subscribe(() => {
        if (this.redraw !== undefined) return;
        this.redraw = window.requestAnimationFrame(() => { this.redraw = undefined; this.onDataUpdated(); });
      }));
      this.register(() => { if (this.redraw !== undefined) window.cancelAnimationFrame(this.redraw); });
    }

    onDataUpdated(): void {
      if (!requireApiVersion("1.10.0") || !this.data) return;
      this.root.empty();
      this.root.addClass("ss-html-bases-view");
      const groups = this.data.groupedData;
      const columns = this.data.properties.filter((name) => name.startsWith("note.") || name.startsWith("formula."));
      if (!this.data.data.some(({ file }) => isHtmlPath(file.path))) {
        this.root.createDiv({ text: t("没有匹配的 HTML 文件"), cls: "ss-html-search-detail" });
        return;
      }
      for (const group of groups) {
        const files = group.entries.filter(({ file }) => isHtmlPath(file.path));
        if (!files.length) continue;
        if (group.hasKey()) this.root.createEl("h4", { text: group.key?.toString() });
        const list = this.root.createDiv({ cls: "ss-html-bases-entries" });
        for (const entry of files) {
          const file = entry.file;
          const props = index.properties(file) ?? {};
          const item = list.createDiv({ cls: "ss-html-bases-entry" });
          const heading = item.createDiv({ cls: "ss-html-bases-heading" });
          const title = heading.createEl("button", { text: typeof props.title === "string" && props.title ? props.title : file.basename,
            attr: { type: "button" } });
          title.addEventListener("click", () => openFile(file));
          const edit = heading.createEl("button", { text: t("编辑属性"), attr: { type: "button" } });
          edit.addEventListener("click", () => editFile(file));
          item.createDiv({ text: file.path, cls: "ss-html-search-detail" });
          const details = item.createEl("dl", { cls: "ss-html-bases-fields" });
          const selected = columns.length ? columns.map((id) => ({ name: id.slice(id.indexOf(".") + 1), id })) :
            Object.keys(props).filter((key) => key !== "title").slice(0, 6).map((name) => ({ name, id: undefined }));
          for (const { id, name } of selected) {
            const value = !id || id.startsWith("note.") ? props[name] : entry.getValue(id)?.toString();
            if (value === undefined || value === null || value === "") continue;
            details.createEl("dt", { text: name });
            details.createEl("dd", { text: typeof value === "object" ? JSON.stringify(value) : String(value) });
          }
        }
      }
    }
  }

  return plugin.registerBasesView(HTML_BASES_VIEW, { name: t("HTML 属性"), icon: "list-tree",
    factory: (controller, root) => new HtmlBasesView(controller, root) });
}
