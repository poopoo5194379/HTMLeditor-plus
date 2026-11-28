import { defaultTreeAdapter, html, parseFragment, type DefaultTreeAdapterTypes } from "parse5";

const activeTags = new Set(["base", "embed", "frame", "iframe", "link", "meta", "object", "script"]);

// Edits and clipboard data can be saved and opened in a browser later.
// Keep rich text and layout while excluding executable and embedded content.
function appendNode(document: Document, parent: ParentNode, node: DefaultTreeAdapterTypes.ChildNode): void {
  if (node.nodeName === "#text" && "value" in node) {
    parent.append(document.createTextNode(node.value));
    return;
  }
  if (node.nodeName === "#comment" && "data" in node) {
    parent.append(document.createComment(node.data));
    return;
  }
  if (!("tagName" in node) || activeTags.has(node.tagName.toLowerCase())) return;
  const element = document.createElementNS(node.namespaceURI, node.tagName);
  for (const attr of node.attrs) {
    const name = attr.name.toLowerCase();
    if (name.startsWith("on") || name === "srcdoc") continue;
    if (["href", "src", "action", "formaction"].includes(name) &&
        /^javascript:/i.test(attr.value.replace(/[\t\r\n]/g, "").trim())) continue;
    const qualifiedName = attr.prefix ? attr.prefix + ":" + attr.name : attr.name;
    if (attr.namespace) element.setAttributeNS(attr.namespace, qualifiedName, attr.value);
    else element.setAttribute(qualifiedName, attr.value);
  }
  const children = "content" in node ? node.content.childNodes : node.childNodes;
  const container = "content" in element && element.content instanceof Object
    ? element.content as DocumentFragment : element;
  for (const child of children) appendNode(document, container, child);
  parent.append(element);
}

export function parseEditableFragment(document: Document, source: string, target?: Element): DocumentFragment {
  const context = defaultTreeAdapter.createElement(
    target?.localName ?? "div", (target?.namespaceURI ?? html.NS.HTML) as html.NS, []
  );
  const parsed = parseFragment(context, source, {});
  const fragment = document.createDocumentFragment();
  for (const node of parsed.childNodes) appendNode(document, fragment, node);
  return fragment;
}

export function replaceEditableContent(target: Element, htmlSource: string): void {
  const container = target.localName === "template" && "content" in target
    ? (target as HTMLTemplateElement).content : target;
  container.replaceChildren(parseEditableFragment(target.ownerDocument, htmlSource, target));
}
