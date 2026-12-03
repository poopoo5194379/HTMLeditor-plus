import { Modal, Notice, Setting, SuggestModal, type App } from "obsidian";
import type { Translate } from "./i18n";
import { parseProperties, type HtmlAnchor, type HtmlProperties } from "./html-knowledge";
import type { HtmlKnowledgeIndex, SearchResult } from "./knowledge-index";

export class PropertiesModal extends Modal {
  constructor(app: App, private readonly t: Translate, private readonly properties: HtmlProperties,
    private readonly save: (properties: HtmlProperties) => Promise<boolean>) { super(app); }

  onOpen(): void {
    this.setTitle(this.t("HTML 文件属性"));
    const { title, tags, ...custom } = this.properties;
    const titleText = typeof title === "string" ? title : "";
    const tagsText = Array.isArray(tags) ? tags.filter((tag) => typeof tag === "string").join(", ") : typeof tags === "string" ? tags : "";
    let nextTitle = titleText;
    let nextTags = tagsText;
    let nextCustom = JSON.stringify(custom, null, 2);
    new Setting(this.contentEl).setName(this.t("标题")).addText((input) => {
      input.setValue(titleText).onChange((value) => { nextTitle = value; });
      input.inputEl.setAttribute("aria-label", this.t("标题"));
    });
    new Setting(this.contentEl).setName(this.t("标签")).setDesc(this.t("用逗号分隔标签，可以使用斜杠建立层级。"))
      .addText((input) => {
        input.setValue(tagsText).onChange((value) => { nextTags = value; });
        input.inputEl.setAttribute("aria-label", this.t("标签"));
      });
    const label = this.contentEl.createEl("label", { cls: "ss-html-field" });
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
    el.createDiv({ text: result.title });
    el.createDiv({ text: [result.file.path, ...result.tags.map((tag) => "#" + tag)].join(" · "), cls: "ss-html-search-detail" });
    if (result.excerpt) el.createDiv({ text: result.excerpt, cls: "ss-html-search-detail" });
  }
  onChooseSuggestion(result: SearchResult): void { this.openResult(result); }
}

export class ChaptersModal extends Modal {
  constructor(app: App, private readonly t: Translate, private readonly anchors: HtmlAnchor[],
    private readonly openChapter: (id: string) => void, private readonly copyChapter: (id: string) => void) { super(app); }

  onOpen(): void {
    this.setTitle(this.t("HTML 章节"));
    const filter = this.contentEl.createEl("input", { type: "search", placeholder: this.t("查找章节或锚点"),
      attr: { "aria-label": this.t("查找章节或锚点") } });
    const results = this.contentEl.createDiv({ cls: "ss-html-data-scroll" });
    const render = (): void => {
      results.empty();
      const query = filter.value.trim().toLowerCase();
      const matched = this.anchors.filter(({ id, label }) => `${label} ${id}`.toLowerCase().includes(query));
      if (!matched.length) results.createDiv({ text: this.t("没有匹配的章节或锚点"), cls: "ss-html-search-detail" });
      for (const { id, label } of matched) {
        new Setting(results).setName(label).setDesc(label === id ? "" : "#" + id)
          .addButton((button) => button.setButtonText(this.t("跳转")).onClick(() => { this.close(); this.openChapter(id); }))
          .addButton((button) => button.setButtonText(this.t("复制章节链接")).onClick(() => this.copyChapter(id)));
      }
    };
    filter.addEventListener("input", render);
    render();
    filter.focus();
  }

  onClose(): void { this.contentEl.empty(); }
}
