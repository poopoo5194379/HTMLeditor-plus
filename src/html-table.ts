import { chinese, type Translate } from "./i18n";
import { parseHTML } from "linkedom";
import type { CommandPayload } from "./core/domain/commands/schema";
import type { GridRows } from "./data-grid";

function getTable(html: string, id: string): HTMLTableElement | undefined {
  return [...parseHTML(html).document.querySelectorAll<HTMLTableElement>("table[data-hs-id]")]
    .find((table) => table.getAttribute("data-hs-id") === id);
}

function cellsIn(table: HTMLTableElement): HTMLTableCellElement[][] {
  return [...table.querySelectorAll("tr")]
    .filter((row) => row.closest("table") === table)
    .map((row) => [...row.children].filter((node): node is HTMLTableCellElement => node.matches("td,th")));
}

function span(cell: HTMLTableCellElement, name: "colspan" | "rowspan"): number {
  const value = Number.parseInt(cell.getAttribute(name) ?? "", 10);
  const min = name === "rowspan" ? 0 : 1;
  return Number.isInteger(value) && value >= min ? Math.min(value, 1000) : 1;
}

function complexCell(cell: HTMLTableCellElement): boolean {
  return Boolean(cell.querySelector("table,script,style,textarea,select,input,canvas,iframe"));
}

export function readHtmlTable(html: string, tableId: string, t: Translate = chinese): GridRows | null {
  const table = getTable(html, tableId);
  if (!table) return null;
  return cellsIn(table).map((cells, row) => cells.map((cell, column) => {
    const id = cell.getAttribute("data-hs-id");
    return {
      id: id ?? "readonly-" + row + "-" + column,
      text: cell.textContent ?? "",
      label: t("第 {0} 行，第 {1} 列", row + 1, column + 1),
      header: cell.localName === "th",
      readOnly: !id || complexCell(cell),
      colSpan: span(cell, "colspan"),
      rowSpan: span(cell, "rowspan")
    };
  }));
}

function textNodesOf(parent: Node): Text[] {
  const result: Text[] = [];
  for (const child of parent.childNodes) {
    if (child.nodeType === 3) result.push(child as Text);
    else result.push(...textNodesOf(child));
  }
  return result;
}

function editCellText(cell: HTMLTableCellElement, value: string): void {
  const old = cell.textContent ?? "";
  const nodes = textNodesOf(cell);
  const firstNonempty = nodes.find((node) => node.data.trim()) ?? nodes[0];
  if (!firstNonempty) {
    cell.appendChild(cell.ownerDocument.createTextNode(value));
    return;
  }

  // Keep unchanged prefixes and suffixes in their original inline elements.
  let prefix = 0;
  while (prefix < old.length && prefix < value.length && old[prefix] === value[prefix]) prefix++;
  let suffix = 0;
  while (suffix < old.length - prefix && suffix < value.length - prefix
      && old[old.length - 1 - suffix] === value[value.length - 1 - suffix]) suffix++;
  const end = old.length - suffix;
  const inserted = value.slice(prefix, value.length - suffix);
  let offset = 0;
  let written = false;
  for (const node of nodes) {
    const data = node.data;
    const next = offset + data.length;
    const eligible = prefix === 0 && end === old.length ? node === firstNonempty : next > prefix;
    const insertion = !written && eligible ? inserted : "";
    if (!written && eligible) written = true;
    if (next > prefix || insertion) {
      const left = data.slice(0, Math.max(0, Math.min(data.length, prefix - offset)));
      const right = data.slice(Math.max(0, Math.min(data.length, end - offset)));
      node.data = left + insertion + right;
    }
    offset = next;
  }
  if (!written) nodes.at(-1)!.data += inserted;
}

export function editHtmlTable(
  html: string,
  tableId: string,
  original: GridRows,
  changed: ReadonlyMap<string, string>,
  t: Translate = chinese
): Extract<CommandPayload, { type: "component.update" }> {
  const table = getTable(html, tableId);
  if (!table) throw new Error(t("原表格已移动或删除"));
  const existing = new Map(cellsIn(table).flat().map((cell) => [cell.getAttribute("data-hs-id"), cell]));
  const before = new Map(original.flat().map((cell) => [cell.id, cell.text]));
  const command: Extract<CommandPayload, { type: "component.update" }> = {
    type: "component.update", texts: [], html: [], styles: [], attributes: []
  };
  for (const [id, value] of changed) {
    const cell = existing.get(id);
    if (!cell || complexCell(cell) || (cell.textContent ?? "") !== before.get(id)) {
      throw new Error(t("表格已修改，请重新打开表格编辑器"));
    }
    if (cell.children.length) {
      const markup = cell.innerHTML;
      editCellText(cell, value);
      command.html.push({ nodeId: id, before: markup, after: cell.innerHTML });
    } else {
      command.texts.push({ nodeId: id, before: cell.textContent ?? "", after: value });
    }
  }
  return command;
}
