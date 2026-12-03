import { Modal, Notice, setIcon, SuggestModal, type App } from "obsidian";
import type { Translate } from "./i18n";
import { parseProperties, type HtmlAnchor, type HtmlProperties } from "./html-knowledge";
import type { HtmlKnowledgeIndex, SearchResult } from "./knowledge-index";

export class PropertiesModal extends Modal {
  constructor(app: App, private readonly t: Translate, private readonly properties: HtmlProperties,
    private readonly save: (properties: HtmlProperties) => Promise<boolean>) { super(app); }

  onOpen(): void {
    this.setTitle(this.t("HTML 文件属性"));
    this.modalEl.addClass("ss-html-ui-modal", "ss-html-properties-modal");
    const { title, tags, ...custom } = this.properties;
    const titleText = typeof title === "string" ? title : "";
    const tagsText = Array.isArray(tags) ? tags.filter((tag) => typeof tag === "string").join(", ") : typeof tags === "string" ? tags : "";
    let nextTitle = titleText;
    let nextTags = tagsText;
    let nextCustom = JSON.stringify(custom, null, 2);
    const fields = this.contentEl.createDiv({ cls: "ss-html-modal-fields" });
    const titleField = fields.createEl("label", { cls: "ss-html-field" });
    titleField.createSpan({ text: this.t("标题") });
    const titleInput = titleField.createEl("input", { type: "text", value: titleText });
    titleInput.addEventListener("input", () => { nextTitle = titleInput.value; });

    const tagsField = fields.createEl("label", { cls: "ss-html-field" });
    tagsField.createSpan({ text: this.t("标签") });
    const tagsInput = tagsField.createEl("input", { type: "text", value: tagsText, attr: { "aria-label": this.t("标签") } });
    tagsInput.addEventListener("input", () => { nextTags = tagsInput.value; });
    tagsField.createSpan({ text: this.t("用逗号分隔标签，可以使用斜杠建立层级。"), cls: "ss-html-field-help" });

    const label = fields.createEl("label", { cls: "ss-html-field" });
    label.createSpan({ text: this.t("自定义属性（JSON）") });
    const input = label.createEl("textarea", { attr: { rows: "6", spellcheck: "false" } });
    input.value = nextCustom;
    input.addEventListener("input", () => { nextCustom = input.value; });
    const actions = this.contentEl.createDiv({ cls: "ss-html-data-footer" });
    const cancel = actions.createEl("button", { text: this.t("取消") });
    cancel.addEventListener("click", () => this.close());
    const save = actions.createEl("button", { text: this.t("保存属性"), cls: "mod-cta" });
    save.addEventListener("click", async () => {
      const result = parseProperties(nextCustom);
      if (!result || Object.hasOwn(result, "title") || Object.hasOwn(result, "tags")) {
        new Notice(this.t("自定义属性请输入 JSON 对象。标题和标签在上方填写。"));
        return;
      }
      if (nextTitle !== titleText) {
        if (nextTitle.trim()) result.title = nextTitle.trim();
      } else if (Object.hasOwn(this.properties, "title")) result.title = title;
      if (nextTags !== tagsText) {
        const list = [...new Set(nextTags.split(/[,，\n]/).map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean))];
        if (list.length) result.tags = list;
      } else if (Object.hasOwn(this.properties, "tags")) result.tags = tags;
      save.disabled = true;
      try { if (await this.save(result)) this.close(); }
      finally { save.disabled = false; }
    });
  }

  onClose(): void { this.contentEl.empty(); }
}

export class HtmlSearchModal extends SuggestModal<SearchResult> {
  constructor(app: App, t: Translate, private readonly index: HtmlKnowledgeIndex,
    private readonly openResult: (result: SearchResult) => void) {
    super(app);
    this.setPlaceholder(t("搜索 HTML 正文、文件名或 #标签"));
    this.emptyStateText = t("没有匹配的 HTML 文件");
  }

  getSuggestions(query: string): SearchResult[] { return this.index.search(query); }
  renderSuggestion(result: SearchResult, el: HTMLElement): void {
    el.addClass("ss-html-search-result");
    setIcon(el.createSpan({ cls: "ss-html-search-icon", attr: { "aria-hidden": "true" } }), result.anchor ? "hash" : "file-code");
    const body = el.createDiv({ cls: "ss-html-search-body" });
    body.createDiv({ text: result.title, cls: "ss-html-search-title" });
    body.createDiv({ text: result.file.path, cls: "ss-html-search-detail" });
    if (result.excerpt) body.createDiv({ text: result.excerpt, cls: "ss-html-search-excerpt" });
    if (result.tags.length) {
      const tags = body.createDiv({ cls: "ss-html-search-tags" });
      for (const tag of result.tags) tags.createSpan({ text: "#" + tag });
    }
  }
  onChooseSuggestion(result: SearchResult): void { this.openResult(result); }
}

export class ChaptersModal extends Modal {
  constructor(app: App, private readonly t: Translate, private readonly anchors: HtmlAnchor[],
    private readonly openChapter: (id: string) => void, private readonly copyChapter: (id: string) => void) { super(app); }

  onOpen(): void {
    this.setTitle(this.t("HTML 章节"));
    this.modalEl.addClass("ss-html-ui-modal", "ss-html-chapters-modal");
    const search = this.contentEl.createDiv({ cls: "ss-html-chapter-search" });
    setIcon(search.createSpan({ attr: { "aria-hidden": "true" } }), "search");
    const filter = search.createEl("input", { type: "search", placeholder: this.t("查找章节或锚点"),
      attr: { "aria-label": this.t("查找章节或锚点") } });
    const results = this.contentEl.createEl("ul", { cls: "ss-html-chapter-list" });
    const render = (): void => {
      results.empty();
      const query = filter.value.trim().toLowerCase();
      const matched = this.anchors.filter(({ id, label }) => `${label} ${id}`.toLowerCase().includes(query));
      if (!matched.length) results.createEl("li", { text: this.t("没有匹配的章节或锚点"), cls: "ss-html-chapter-empty" });
      for (const { id, label } of matched) {
        const row = results.createEl("li", { cls: "ss-html-chapter-row" });
        const item = row.createDiv({ cls: "ss-html-chapter-item" });
        item.createDiv({ text: label });
        if (label !== id) item.createEl("code", { text: "#" + id });
        const actions = row.createDiv({ cls: "ss-html-chapter-actions" });
        const open = actions.createEl("button", { text: this.t("跳转"), attr: { type: "button" } });
        open.addEventListener("click", () => { this.close(); this.openChapter(id); });
        const name = this.t("复制章节链接");
        const copy = actions.createEl("button", { cls: "ss-html-icon-only", attr: { type: "button", "aria-label": name, title: name } });
        setIcon(copy, "copy");
        copy.addEventListener("click", () => this.copyChapter(id));
      }
    };
    filter.addEventListener("input", render);
    render();
    filter.focus();
  }

  onClose(): void { this.contentEl.empty(); }
}
