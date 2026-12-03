import { Notice, setIcon } from "obsidian";
import { parseProperties, type HtmlProperties } from "./html-knowledge";
import type { Translate } from "./i18n";

const names = { text: "文本", number: "数字", boolean: "复选框", date: "日期", list: "列表", json: "复杂值" } as const;
type PropertyType = keyof typeof names;
type Row = { key: HTMLInputElement; value: () => unknown };
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function typeFor(value: unknown): PropertyType {
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string") {
    const date = new Date(value);
    return isoDate.test(value) && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? "date" : "text";
  }
  return Array.isArray(value) && value.every((item) => ["string", "number", "boolean"].includes(typeof item)) ? "list" : "json";
}

export class PropertyFields {
  private rows: Row[] = [];
  private readonly list: HTMLElement;
  private readonly add: HTMLButtonElement;
  private readonly advanced: HTMLButtonElement;
  private readonly json: HTMLTextAreaElement;

  constructor(parent: HTMLElement, private readonly t: Translate, values: HtmlProperties) {
    const section = parent.createDiv({ cls: "ss-html-property-fields" });
    const bar = section.createDiv({ cls: "ss-html-property-bar" });
    bar.createEl("h3", { text: t("自定义属性") });
    this.advanced = bar.createEl("button", { text: t("高级 JSON"), attr: { type: "button", "aria-expanded": "false" } });
    this.list = section.createDiv({ cls: "ss-html-property-rows" });
    this.add = section.createEl("button", { text: t("添加属性"), attr: { type: "button" } });
    this.add.addEventListener("click", () => this.row("", "").key.focus());
    this.json = section.createEl("textarea", { attr: { "aria-label": t("自定义属性（JSON）"), rows: "8", spellcheck: "false" } });
    this.json.hidden = true;
    this.render(values);
    this.advanced.addEventListener("click", () => this.toggle());
  }

  value(): HtmlProperties | null {
    const result = this.json.hidden ? this.readRows() : parseProperties(this.json.value);
    if (result && !Object.hasOwn(result, "title") && !Object.hasOwn(result, "tags")) return result;
    new Notice(this.t("属性名必须唯一，属性值须匹配所选类型"));
    return null;
  }

  private toggle(): void {
    const values = this.value();
    if (!values) return;
    const advanced = this.json.hidden;
    this.json.hidden = !advanced;
    this.list.hidden = this.add.hidden = advanced;
    this.advanced.setAttribute("aria-expanded", String(advanced));
    this.advanced.setText(this.t(advanced ? "返回可视化编辑" : "高级 JSON"));
    if (advanced) {
      this.json.value = JSON.stringify(values, null, 2);
      this.json.focus();
    } else this.render(values);
  }

  private render(values: HtmlProperties): void {
    this.list.empty();
    this.rows = [];
    for (const [key, value] of Object.entries(values)) this.row(key, value);
  }

  private readRows(): HtmlProperties | null {
    const entries = new Map<string, unknown>();
    for (const row of this.rows) {
      const key = row.key.value.trim();
      const value = row.value();
      if (!key && value === "") continue;
      if (!key || entries.has(key) || value === undefined || ["__proto__", "constructor", "prototype"].includes(key)) return null;
      entries.set(key, value);
    }
    return Object.fromEntries(entries);
  }

  private row(key: string, original: unknown): Row {
    const el = this.list.createDiv({ cls: "ss-html-property-row" });
    const name = el.createEl("input", { type: "text", value: key, placeholder: this.t("属性名"), attr: { "aria-label": this.t("属性名") } });
    const type = el.createEl("select", { attr: { "aria-label": this.t("属性类型") } });
    const initialType = typeFor(original);
    for (const [value, label] of Object.entries(names)) {
      if (value !== "json" || initialType === "json") type.createEl("option", { value, text: this.t(label) });
    }
    type.value = initialType;
    const field = el.createDiv({ cls: "ss-html-property-value" });
    const row: Row = { key: name, value: () => original };
    const renderValue = (): void => {
      field.empty();
      const kind = type.value as PropertyType;
      const initial = kind === initialType ? original : undefined;
      const aria = { "aria-label": this.t("属性值") };
      if (kind === "json") {
        field.createSpan({ cls: "ss-html-field-help", text: this.t("在高级 JSON 中编辑") });
        row.value = () => original;
      } else if (kind === "list") {
        const input = field.createEl("textarea", { placeholder: this.t("每行一项"), attr: { ...aria, rows: "2" } });
        const before = Array.isArray(initial) ? initial.join("\n") : "";
        input.value = before;
        row.value = () => input.value === before && Array.isArray(initial) ? initial : input.value.split(/\r?\n/).filter((line) => line.trim());
      } else {
        const input = field.createEl("input", { type: kind === "boolean" ? "checkbox" : kind,
          attr: { ...aria, ...(kind === "number" ? { step: "any" } : {}) } });
        if (kind === "boolean") input.checked = initial === true;
        else input.value = typeof initial === "string" || typeof initial === "number" ? String(initial) : "";
        row.value = () => kind === "boolean" ? input.checked : kind === "number"
          ? Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : undefined
          : kind === "date" && !isoDate.test(input.value) ? undefined : input.value;
      }
    };
    type.addEventListener("change", renderValue);
    renderValue();
    const remove = el.createEl("button", { cls: "ss-html-icon-only", attr: { type: "button", "aria-label": this.t("移除属性"), title: this.t("移除属性") } });
    setIcon(remove, "trash-2");
    remove.addEventListener("click", () => {
      this.rows = this.rows.filter((item) => item !== row);
      el.remove();
      this.add.focus();
    });
    this.rows.push(row);
    return row;
  }
}
