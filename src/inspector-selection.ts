import type { SelectionSnapshot } from "./core/editor-runtime/protocol";

export interface InspectorSelection extends SelectionSnapshot {
  ancestors?: Array<{ id: string; label: string }>;
  tableId?: string;
  appearance?: {
    left: string;
    top: string;
    color: string;
    fontFamily: string;
    fontWeight: string;
    fontStyle: string;
    textDecoration: string;
    lineHeight: string;
    padding: string;
    margin: string;
    opacity: string;
  };
}

export function describeInspectorSelection(selection: SelectionSnapshot): InspectorSelection {
  if (!selection.nodeId) return selection;
  const node = document.querySelector<HTMLElement>('[data-hs-id="' + CSS.escape(selection.nodeId) + '"]');
  if (!node) return selection;

  const ancestors: NonNullable<InspectorSelection["ancestors"]> = [];
  for (let parent = node.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const id = parent.dataset.hsId;
    if (!id || id.startsWith("dyn_")) continue;
    const firstClass = [...parent.classList].find((value) => !value.startsWith("hs-"));
    const suffix = parent.id ? "#" + parent.id : firstClass ? "." + firstClass : "";
    ancestors.push({ id, label: "<" + parent.localName + ">" + suffix });
  }
  const tableId = node.closest("table")?.getAttribute("data-hs-id");
  const style = getComputedStyle(node);
  return {
    ...selection,
    ancestors,
    ...(tableId && !tableId.startsWith("dyn_") ? { tableId } : {}),
    appearance: {
      left: style.left, top: style.top, color: style.color, fontFamily: style.fontFamily,
      fontWeight: style.fontWeight, fontStyle: style.fontStyle, textDecoration: style.textDecorationLine,
      lineHeight: style.lineHeight, padding: style.padding, margin: style.margin, opacity: style.opacity
    }
  };
}
