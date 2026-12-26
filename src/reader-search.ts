// Runs in the isolated document. Preserve text offsets across inline elements.
type TextPart = { node: Text; start: number };

function findRanges(query: string): Range[] {
  const ranges: Range[] = [];
  if (!query || !document.body) return ranges;
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  let parts: TextPart[] = [];
  let text = "";

  function finishBlock(): void {
    let index = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      while (parts[index + 1] && parts[index + 1]!.start <= start) index++;
      const first = parts[index]!;
      while (parts[index + 1] && parts[index + 1]!.start < end) index++;
      const last = parts[index]!;
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      if (range.getClientRects().length) ranges.push(range);
    }
    parts = [];
    text = "";
  }

  function visit(element: Element): void {
    if (element.matches("script,style,template,noscript,textarea,select,svg")) return;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0") return;
    const block = !style.display.startsWith("inline") && style.display !== "contents";
    if (block || element.localName === "br") finishBlock();
    for (const child of element.childNodes) {
      if (child instanceof Element) visit(child);
      else if (child instanceof Text && child.length) {
        parts.push({ node: child, start: text.length });
        text += child.data;
      }
    }
    if (block) finishBlock();
  }
  visit(document.body);
  finishBlock();
  return ranges;
}

function revealRange(range: Range): void {
  // Scroll nested report panels as well as the document, without moving focus.
  let parent = range.startContainer.parentElement;
  while (parent) {
    const root = parent === document.scrollingElement;
    if (root || parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth) {
      const bounds = root ? { top: 0, left: 0 } : parent.getBoundingClientRect();
      const rect = range.getBoundingClientRect();
      const top = rect.top - bounds.top;
      const left = rect.left - bounds.left;
      if (top < 0 || top + rect.height > parent.clientHeight) {
        parent.scrollTop += top - (parent.clientHeight - rect.height) / 2;
      }
      if (left < 0 || left + rect.width > parent.clientWidth) parent.scrollLeft += left;
    }
    parent = parent.parentElement;
  }
}

function sourceAnchor(range: Range): string {
  const start = range.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  const parent = element?.closest("[id]");
  let anchor = "";
  for (const heading of document.querySelectorAll("h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]")) {
    if (heading.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_PRECEDING) break;
    anchor = heading.id;
  }
  return anchor || parent?.id || "";
}

export function installReader(send: (message: unknown) => void): (query: string, step: number) => void {
  let ranges: Range[] = [];
  let current = 0;
  let previous = "";
  let fallback: Range | undefined;
  const highlights = CSS.highlights;

  window.addEventListener("keydown", (event) => {
    if (!event.isTrusted || event.isComposing || event.altKey || event.shiftKey ||
        !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "f") return;
    if (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable]")) return;
    event.preventDefault();
    event.stopPropagation();
    send({ type: "find" });
  }, true);
  document.addEventListener("selectionchange", () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount || selection.getRangeAt(0) === fallback) {
      send({ type: "selection" });
      return;
    }
    const range = selection.getRangeAt(0);
    const text = selection.toString();
    if (!text.trim() || !document.body.contains(range.commonAncestorContainer)) {
      send({ type: "selection" });
      return;
    }
    const container = document.createElement("div");
    container.append(range.cloneContents());
    let enclosing = range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    while (enclosing && enclosing !== document.body) {
      if (enclosing.matches("strong,b,em,i,code,s,del,a")) {
        const wrapper = enclosing.cloneNode(false) as Element;
        wrapper.append(...container.childNodes);
        container.append(wrapper);
      }
      enclosing = enclosing.parentElement;
    }
    send({ type: "selection", text, html: container.innerHTML, anchor: sourceAnchor(range) });
  });

  return (query, step) => {
    if (fallback && window.getSelection()?.rangeCount && window.getSelection()?.getRangeAt(0) === fallback) {
      window.getSelection()?.removeAllRanges();
    }
    fallback = undefined;
    highlights?.delete("he-current");
    if (previous !== query || !step || ranges.some(range => !range.startContainer.isConnected)) {
      highlights?.delete("he-find");
      ranges = findRanges(query);
      current = 0;
      previous = query;
      if (ranges.length && highlights && typeof Highlight === "function") {
        const all = new Highlight();
        for (const match of ranges) all.add(match);
        highlights.set("he-find", all);
      }
    } else if (ranges.length) current = (current + step + ranges.length) % ranges.length;
    const range = ranges[current];
    if (range) {
      if (highlights && typeof Highlight === "function") {
        const active = new Highlight(range);
        active.priority = 1;
        highlights.set("he-current", active);
      } else {
        fallback = range;
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      }
      revealRange(range);
    }
    send({ type: "matches", total: ranges.length, current: range ? current + 1 : 0 });
  };
}
