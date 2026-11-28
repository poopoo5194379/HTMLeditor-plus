import type { Message, Translate } from "./i18n";
import { Notice, type App } from "obsidian";
import { ChartDataSchema } from "./core/domain/charts/chart-types";
import type { HostToEditorPayload } from "./core/editor-runtime/protocol";
import type { InspectorSelection } from "./inspector-selection";
import { DataGridModal } from "./data-grid-modal";
import { chartGrid, patchChartGrid } from "./chart-grid";

const tabs = { content: "内容", layout: "布局", style: "样式" } as const;
type Panel = keyof typeof tabs;

interface InspectorActions {
  send(payload: HostToEditorPayload): void;
  editTable(tableId: string): void;
  imageSource(value: string | undefined): string;
  replaceImage(path: string): void;
}

function colorHex(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  if (/^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase();
  const channels = color.match(/^rgba?\((\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)/i)?.slice(1);
  return channels ? "#" + channels.map((value) => Number(value).toString(16).padStart(2, "0")).join("") : fallback;
}

function pixels(value: string | undefined): string {
  const numeric = Number.parseFloat(value ?? "");
  return Number.isFinite(numeric) ? String(Math.round(numeric * 100) / 100) : "";
}

export class EditorInspector {
  private selection: InspectorSelection | null = null;
  private panel: Panel = "content";

  constructor(private readonly app: App, private readonly root: HTMLElement, private readonly t: Translate, private readonly actions: InspectorActions) {}

  get nodeId(): string | undefined { return this.selection?.nodeId; }

  setSelection(selection: InspectorSelection | null): void {
    const sameNode = !!selection?.nodeId && this.selection?.nodeId === selection.nodeId;
    this.selection = selection;
    const focused = this.root.ownerDocument.activeElement;
    if (sameNode && focused?.matches("input,textarea,select") && this.root.contains(focused)) return;
    this.render();
  }

  refreshLanguage(): void { this.render(); }

  private render(): void {
    const root = this.root;
    const selection = this.selection;
    const scrollTop = root.scrollTop;
    root.empty();
    root.createEl("h4", { text: this.t("属性"), cls: "ss-html-inspector-title" });
    if (!selection?.nodeId) {
      root.createDiv({ cls: "ss-html-selection-hint", text: this.t("在画布上选择一个元素，查看它的内容、布局和样式。") });
      return;
    }

    const navigation = root.createDiv({ cls: "ss-html-inspector-nav" });
    const name = selection.chart ? this.t("图表") : "<" + selection.tagName.toLowerCase() + ">";
    navigation.createDiv({ cls: "ss-html-selection-name", text: selection.count > 1 ? this.t("已选择 {0} 个元素", selection.count) : name });
    if (selection.ancestors?.length) {
      const parents = navigation.createEl("select", { attr: { "aria-label": this.t("选择父级模块") } });
      parents.createEl("option", { text: this.t("选择父级模块"), value: "" });
      for (const parent of selection.ancestors) parents.createEl("option", { text: parent.label, value: parent.id });
      parents.addEventListener("change", () => {
        if (parents.value) {
          const nodeId = parents.value;
          parents.blur();
          this.actions.send({ action: "locate-node", nodeId });
        }
      });
    }
    if (selection.tableId) {
      const tableId = selection.tableId;
      this.button(navigation, "编辑表格数据", () => this.actions.editTable(tableId));
    }

    const toolbar = root.createDiv({ cls: "ss-html-inspector-tabs", attr: { "aria-label": this.t("属性分类") } });
    for (const panel of Object.keys(tabs) as Panel[]) {
      const button = this.button(toolbar, tabs[panel], () => {
        this.panel = panel;
        this.root.scrollTop = 0;
        this.render();
      });
      button.setAttribute("aria-pressed", String(panel === this.panel));
      if (panel === this.panel) button.addClass("is-active");
    }

    const body = root.createDiv({ cls: "ss-html-inspector-body" });
    switch (this.panel) {
      case "content": this.renderContent(body, selection); break;
      case "layout": this.renderLayout(body, selection); break;
      case "style": this.renderStyle(body, selection); break;
    }
    root.scrollTop = scrollTop;
  }

  private renderContent(parent: HTMLElement, selection: InspectorSelection): void {
    if (selection.chart?.editable) this.renderChart(parent, selection.chart);
    else if (selection.chart?.conversion?.supported) {
      this.button(parent, "转换为可编辑图表", () => this.actions.send({ action: "convert-svg-chart" }));
    }

    if (selection.canEditText && !selection.chart) {
      const field = parent.createEl("label", { cls: "ss-html-field", text: this.t("文字内容") });
      const text = field.createEl("textarea", { attr: { rows: "3" } });
      text.value = selection.text;
      this.button(parent, "应用文字", () => {
        if (text.value !== selection.text) this.actions.send({ action: "set-text", text: text.value });
      });
    } else if (selection.canEditRichText) {
      this.button(parent, "在画布中编辑文字", () => this.actions.send({ action: "edit-selected" }));
    }

    if (selection.tagName.toLowerCase() === "img") {
      const original = this.actions.imageSource(selection.imageSrc);
      const source = this.field(parent, "图片路径", original);
      this.button(parent, "替换图片", () => {
        const path = source.value.trim();
        if (path && path !== original) this.actions.replaceImage(path);
      });
    }
  }

  private renderChart(parent: HTMLElement, chart: NonNullable<InspectorSelection["chart"]>): void {
    const title = this.field(parent, "图表标题", chart.title ?? "");
    const color = this.field(parent, "图表主色", colorHex(chart.primaryColor, "#5470c6"), "color");
    const legend = this.field(parent, "显示图例", "", "checkbox");
    legend.checked = chart.legendVisible ?? false;
    legend.indeterminate = chart.legendVisible === undefined;
    const chartData = chart.data;
    if (chartData?.series.length) {
      this.button(parent, "以表格编辑图表数据", () => {
        new DataGridModal(this.app, this.t, this.t("编辑图表数据"), chartGrid(chartData, this.t), (changes) => {
          if (this.selection?.chart?.key !== chart.key) return false;
          try {
            this.actions.send({ action: "chart-patch", patch: { data: patchChartGrid(chartData, changes, this.t) } });
            return true;
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
            return false;
          }
        }).open();
      });
    }
    const json = parent.createEl("details", { cls: "ss-html-json" });
    json.createEl("summary", { text: this.t("图表数据 JSON") });
    const label = json.createEl("label", { cls: "ss-html-field", text: this.t("图表数据（JSON）") });
    const initial = JSON.stringify(chartData, null, 2) ?? "";
    const data = label.createEl("textarea", { attr: { rows: "8", spellcheck: "false" } });
    data.value = initial;
    data.disabled = !chartData;
    this.button(parent, "应用图表更改", () => {
      try {
        const patch = data.value !== initial ? ChartDataSchema.parse(JSON.parse(data.value)) : undefined;
        const colorChanged = color.value !== color.defaultValue;
        this.actions.send({ action: "chart-patch", patch: {
          ...(title.value !== (chart.title ?? "") ? { title: title.value } : {}),
          ...(!legend.indeterminate && legend.checked !== chart.legendVisible ? { legendVisible: legend.checked } : {}),
          ...(colorChanged ? { primaryColor: color.value } : {}),
          ...(patch ? { data: patch } : {})
        } });
      } catch {
        new Notice(this.t("图表数据需要是有效的 JSON，并包含 series 数组。"));
      }
    });
  }

  private renderLayout(parent: HTMLElement, selection: InspectorSelection): void {
    const size = this.group(parent, "尺寸");
    const fields = size.createDiv({ cls: "ss-html-field-pair" });
    const width = this.field(fields, "宽度（px）", String(selection.width), "number");
    const height = this.field(fields, "高度（px）", String(selection.height), "number");
    this.button(size, "应用尺寸", () => this.styles([
      ["width", this.changedPixels(width, 1)], ["height", this.changedPixels(height, 1)]
    ]));

    const position = this.group(parent, "位置");
    this.button(position, selection.freeMovement ? "退出自由定位" : "自由定位", () => {
      this.actions.send({ action: "toggle-free" });
    });
    const coordinateRow = position.createDiv({ cls: "ss-html-field-pair" });
    const x = this.field(coordinateRow, "X（px）", pixels(selection.appearance?.left), "number");
    const y = this.field(coordinateRow, "Y（px）", pixels(selection.appearance?.top), "number");
    const positioned = selection.freeMovement || ["absolute", "fixed"].includes(selection.position);
    x.disabled = y.disabled = !positioned;
    const apply = this.button(position, "应用位置", () => this.styles([
      ["left", this.changedPixels(x)], ["top", this.changedPixels(y)]
    ]));
    apply.disabled = !positioned;

    const nudges = position.createDiv({ cls: "ss-html-action-row" });
    for (const [name, dx, dy] of [["左移", -10, 0], ["上移", 0, -10], ["下移", 0, 10], ["右移", 10, 0]] as const) {
      this.button(nudges, name, () => this.actions.send({ action: "nudge", dx, dy })).disabled = !selection.freeMovement;
    }
    const stack = this.group(parent, "叠放");
    const current = this.field(stack, "层级", String(selection.zIndex ?? 0), "number");
    this.button(stack, "应用层级", () => {
      if (current.value !== current.defaultValue && current.value !== "" && Number.isInteger(current.valueAsNumber)) {
        this.styles([["z-index", current.value]]);
      }
    });
    for (const [label, delta] of [["上移一层", 1], ["下移一层", -1]] as const) {
      this.button(stack, label, () => this.actions.send({ action: "adjust-zindex", delta }));
    }

    const alignment = this.group(parent, "多选对齐");
    const row = alignment.createDiv({ cls: "ss-html-action-row" });
    for (const [label, value] of [
      ["左边缘", "left"], ["水平中", "center"], ["右边缘", "right"],
      ["上边缘", "top"], ["垂直中", "middle"], ["下边缘", "bottom"]
    ] as const) {
      this.button(row, label, () => this.actions.send({ action: "align", alignment: value })).disabled = selection.count < 2;
    }
  }

  private renderStyle(parent: HTMLElement, selection: InspectorSelection): void {
    const text = this.group(parent, "文字");
    const appearance = selection.appearance;
    const range = selection.hasTextSelection ? selection.textFormat : undefined;
    if (range) text.createDiv({ cls: "ss-html-selection-hint", text: this.t("字号和颜色将应用到选中文字。") });
    const fields = text.createDiv({ cls: "ss-html-field-pair" });
    const size = this.field(fields, "字号（px）", pixels(range?.fontSize || selection.fontSize), "number");
    const color = this.field(fields, "字体颜色", colorHex(range?.foreColor || appearance?.color, "#000000"), "color");
    const font = this.field(text, "字体", appearance?.fontFamily ?? "");
    const lineHeight = this.field(text, "行高", appearance?.lineHeight ?? "");
    this.button(text, "应用文字样式", () => {
      const fontSize = this.changedPixels(size, 1);
      const nextColor = color.value !== color.defaultValue ? color.value : undefined;
      if (range) {
        if (fontSize) this.actions.send({ action: "text-style", property: "font-size", value: fontSize });
        if (nextColor) this.actions.send({ action: "text-style", property: "color", value: nextColor });
      }
      this.styles([
        ["font-size", range ? undefined : fontSize], ["color", range ? undefined : nextColor],
        ["font-family", this.changedCss(font, "font-family")], ["line-height", this.changedCss(lineHeight, "line-height")]
      ]);
    });
    const format = text.createDiv({ cls: "ss-html-action-row" });
    for (const [label, property, value, active] of [
      ["加粗", "font-weight", "bold", range?.bold ?? Number(appearance?.fontWeight) >= 600],
      ["斜体", "font-style", "italic", range?.italic ?? appearance?.fontStyle === "italic"],
      ["下划线", "text-decoration", "underline", range?.underline ?? appearance?.textDecoration.includes("underline")]
    ] as const) {
      const button = this.button(format, label, () => {
        if (range) this.actions.send({ action: "text-style", property, value });
        else this.styles([[property, active ? (property === "text-decoration" ? "none" : "normal") : value]]);
      });
      button.addEventListener("mousedown", (event) => { if (range) event.preventDefault(); });
      button.setAttribute("aria-pressed", String(!!active));
    }

    const alignment = this.group(parent, "文字对齐");
    const actions = alignment.createDiv({ cls: "ss-html-action-row" });
    for (const [label, value] of [["左对齐", "left"], ["居中", "center"], ["右对齐", "right"]] as const) {
      const button = this.button(actions, label, () => this.styles([["text-align", value]]));
      button.setAttribute("aria-pressed", String(selection.textAlign === value));
    }

    const box = this.group(parent, "外观");
    const boxRow = box.createDiv({ cls: "ss-html-field-pair" });
    const background = this.field(boxRow, "背景颜色", colorHex(selection.backgroundColor, "#ffffff"), "color");
    const radius = this.field(boxRow, "圆角（px）", pixels(selection.borderRadius), "number");
    const padding = this.field(box, "内边距", appearance?.padding ?? "");
    const margin = this.field(box, "外边距", appearance?.margin ?? "");
    const opacity = this.field(box, "不透明度", appearance?.opacity ?? "");
    this.button(box, "应用外观", () => this.styles([
      ["background-color", background.value !== background.defaultValue ? background.value : undefined],
      ["border-radius", this.changedPixels(radius, 0)], ["padding", this.changedCss(padding, "padding")],
      ["margin", this.changedCss(margin, "margin")], ["opacity", this.changedCss(opacity, "opacity")]
    ]));
    this.button(box, "去掉背景", () => this.styles([["background-color", "transparent"]]));
  }

  private changedPixels(input: HTMLInputElement, min = -Infinity): string | undefined {
    return input.value !== input.defaultValue && Number.isFinite(input.valueAsNumber) && input.valueAsNumber >= min
      ? input.value + "px" : undefined;
  }

  private changedCss(input: HTMLInputElement, property: string): string | undefined {
    const value = input.value.trim();
    return value !== input.defaultValue && CSS.supports(property, value) ? value : undefined;
  }

  private styles(values: ReadonlyArray<readonly [string, string | undefined]>): void {
    const declarations = values.flatMap(([property, value]) => value === undefined ? [] : [{ property, value, priority: "" as const }]);
    if (declarations.length) this.actions.send({ action: "set-style", declarations });
  }

  private group(parent: HTMLElement, title: Message): HTMLElement {
    const section = parent.createEl("section", { cls: "ss-html-section" });
    section.createEl("h5", { text: this.t(title) });
    return section;
  }

  private field(parent: HTMLElement, title: Message, value: string, type = "text"): HTMLInputElement {
    const label = parent.createEl("label", { cls: "ss-html-field", text: this.t(title) });
    return label.createEl("input", { attr: { type, value, ...(type === "number" ? { step: "any" } : {}) } });
  }

  private button(parent: HTMLElement, title: Message, action: () => void): HTMLButtonElement {
    const button = parent.createEl("button", { text: this.t(title), attr: { type: "button" } });
    button.addEventListener("click", action);
    return button;
  }
}
