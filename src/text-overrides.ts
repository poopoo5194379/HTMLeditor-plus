import { replaceEditableContent } from "./core/shared/markup-fragment";

export const TEXT_OVERRIDE_ATTRIBUTE = "data-hs-text-override";

interface TextOverride {
  nodeId: string;
  tag: string;
  original: string;
  updated: string;
  key?: { name: string; value: string };
}

export function readTextOverride(node: Element): TextOverride | undefined {
  const raw = node.getAttribute(TEXT_OVERRIDE_ATTRIBUTE);
  if (!raw) return;
  try {
    const value = JSON.parse(raw) as Partial<TextOverride> | null;
    if (value && typeof value.nodeId === "string" && value.nodeId.startsWith("node_")
        && value.nodeId === node.getAttribute("data-hs-id") && value.tag === node.localName
        && typeof value.original === "string" && typeof value.updated === "string") {
      return value as TextOverride;
    }
  } catch { /* Invalid metadata is not editable. */ }
}

export function rememberTextOverride(node: Element, before: string, after: string): void {
  if (node.children.length > 0 || node.closest("svg,canvas,script,style,select,iframe,textarea"))
    return;
  const nodeId = node.getAttribute("data-hs-id");
  if (!nodeId?.startsWith("node_") || before === after) return;
  const original = readTextOverride(node)?.original ?? before;
  if (original === after) {
    node.removeAttribute(TEXT_OVERRIDE_ATTRIBUTE);
    return;
  }
  const name = ["id", "data-key", "data-id", "data-uid"].find((attribute) => node.getAttribute(attribute));
  const key = name ? { name, value: node.getAttribute(name)! } : undefined;
  node.setAttribute(TEXT_OVERRIDE_ATTRIBUTE, JSON.stringify({
    nodeId, tag: node.localName, original, updated: after, key
  } satisfies TextOverride));
}

export function beforeTextForRichEdit(node: Element, html: string): string | undefined {
  const scratch = node.ownerDocument.createElement("span");
  replaceEditableContent(scratch, html);
  return scratch.children.length ? undefined : scratch.textContent ?? "";
}

/**
 * Only touch the marked source element, only when author code restores the
 * observed original text, and never reconstruct HTML in a live layout.
 */
export function replayTextOverride(node: Element, root: Document): void {
  const override = readTextOverride(node);
  if (!override || node.children.length || node.closest("[contenteditable=true],svg,canvas,script,style,select,iframe,textarea")
      || node.textContent !== override.original) return;
  if (override.key && (!["id", "data-key", "data-id", "data-uid"].includes(override.key.name)
      || node.getAttribute(override.key.name) !== override.key.value)) return;
  const sameNodes = root.querySelectorAll('[data-hs-id="' + CSS.escape(override.nodeId) + '"]');
  if (sameNodes.length !== 1 || sameNodes[0] !== node) return;
  const text = node.firstChild;
  if (text?.nodeType === Node.TEXT_NODE && !text.nextSibling) text.nodeValue = override.updated;
  else node.textContent = override.updated;
}
