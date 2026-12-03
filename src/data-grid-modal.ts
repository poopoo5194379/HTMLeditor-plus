import type { Translate } from "./i18n";
import { Modal, type App } from "obsidian";
import type { GridRows } from "./data-grid";

export class DataGridModal extends Modal {
  constructor(
    app: App,
    private readonly t: Translate,
    private readonly title: string,
    private readonly rows: GridRows,
    private readonly onApply: (changes: ReadonlyMap<string, string>) => boolean | Promise<boolean>
  ) { super(app); }

  onOpen(): void {
    this.setTitle(this.title);
    this.modalEl.addClass("ss-html-ui-modal", "ss-html-data-modal");
    const scroller = this.contentEl.createDiv({ cls: "ss-html-data-scroll" });
    const table = scroller.createEl("table", { cls: "ss-html-data-grid", attr: { "aria-label": this.title } });
    const body = table.createEl("tbody");
    const slots: Array<Array<HTMLTextAreaElement | null | undefined>> = [];
    const inputs = new Map<string, { control: HTMLTextAreaElement; initial: string }>();
    for (const [rowIndex, cells] of this.rows.entries()) {
      const pinnedHeader = rowIndex === 0 && cells.length > 0 && cells.every((cell) => cell.header && (cell.rowSpan ?? 1) === 1);
      const tr = body.createEl("tr", { cls: pinnedHeader ? "ss-html-grid-heading" : undefined });
      const row = slots[rowIndex] ?? (slots[rowIndex] = []);
      let column = 0;
      for (const cell of cells) {
        while (row[column] !== undefined) column++;
        const td = tr.createEl(cell.header ? "th" : "td");
        td.colSpan = cell.colSpan ?? 1;
        td.rowSpan = cell.rowSpan ?? 1;
        let control: HTMLTextAreaElement | null = null;
        if (cell.readOnly) {
          td.setText(cell.text);
        } else {
          control = td.createEl("textarea", { attr: { rows: "1", "aria-label": cell.label, spellcheck: "false" } });
          control.value = cell.text;
          inputs.set(cell.id, { control, initial: control.value });
        }
        const startColumn = column;
        const rowEnd = td.rowSpan === 0 ? this.rows.length : Math.min(rowIndex + td.rowSpan, this.rows.length);
        for (let y = rowIndex; y < rowEnd; y++) {
          const destination = slots[y] ?? (slots[y] = []);
          for (let x = column; x < column + td.colSpan; x++) destination[x] = null;
        }
        row[column] = control;
        if (control) {
          control.addEventListener("paste", (event) => {
            const text = event.clipboardData?.getData("text/plain");
            if (!text?.includes("\t")) return;
            event.preventDefault();
            const pasted = text.replace(/\r?\n$/, "").split(/\r?\n/);
            for (const [dy, line] of pasted.entries()) {
              for (const [dx, value] of line.split("\t").entries()) {
                const target = slots[rowIndex + dy]?.[startColumn + dx];
                if (target) target.value = value;
              }
            }
          });
        }
        column += td.colSpan;
      }
    }

    const footer = this.contentEl.createDiv({ cls: "ss-html-data-footer" });
    const cancel = footer.createEl("button", { text: this.t("取消"), attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const apply = footer.createEl("button", { cls: "mod-cta", text: this.t("应用数据"), attr: { type: "button" } });
    apply.addEventListener("click", async () => {
      apply.disabled = true;
      try {
        const changed = new Map<string, string>();
        for (const [id, { control, initial }] of inputs) {
          if (control.value !== initial) changed.set(id, control.value);
        }
        if (!changed.size || await this.onApply(changed)) this.close();
      } finally {
        apply.disabled = false;
      }
    });
  }

  onClose(): void { this.contentEl.empty(); }
}
