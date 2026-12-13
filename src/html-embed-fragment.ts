import { isHtmlPath } from "./html-knowledge";

export const HTML_EMBED_BLOCK = "html-editor-embed";
const defaultWidth = 600;
const defaultHeight = 400;

export type HtmlEmbed = { path: string; id: string; width: number; height: number };

export function parseHtmlEmbed(source: string): HtmlEmbed | null {
  const match = /^([^#|\r\n]+)#([^|\r\n]+?)(?:\|(\d{1,4})[xX](\d{1,4}))?$/.exec(source.trim());
  if (!match) return null;
  const path = match[1]!.trim();
  if (!isHtmlPath(path) || /^(?:(?:[\w+.-]+:)|\/\/|\\)/.test(path)) return null;
  const width = Number(match[3] ?? defaultWidth);
  const height = Number(match[4] ?? defaultHeight);
  if (width < 80 || height < 80 || width > 2400 || height > 2400) return null;
  try {
    const id = decodeURIComponent(match[2]!.trim());
    return id && !/[\r\n]/.test(id) ? { path, id, width, height } : null;
  } catch {
    return null;
  }
}

export function htmlEmbedMarkdown(path: string, id: string): string {
  return ["```" + HTML_EMBED_BLOCK, path + "#" + encodeURIComponent(id) + "|" + defaultWidth + "x" + defaultHeight, "```"].join("\n");
}

export class HtmlFragmentError extends Error {
  constructor(readonly reason: "missing" | "duplicate" | "empty") {
    super(reason);
  }
}

export function isolateHtmlFragment(document: Document, id: string): void {
  // Embeds render only the saved content and bundled declarative charts.
  for (const element of document.querySelectorAll("script, iframe, frame, object, embed, meta[http-equiv]")) element.remove();
  const matches = [...document.body.querySelectorAll("[id]")].filter((element) => element.id === id);
  if (matches.length !== 1) throw new HtmlFragmentError(matches.length ? "duplicate" : "missing");
  const target = matches[0]!;
  const contents = new Set<Node>([target]);
  const headingLevel = /^H([1-6])$/i.exec(target.tagName)?.[1];
  if (headingLevel) {
    for (let sibling = target.nextSibling; sibling; sibling = sibling.nextSibling) {
      const next = sibling.nodeType === 1 ? /^H([1-6])$/i.exec((sibling as Element).tagName)?.[1] : undefined;
      if (next && Number(next) <= Number(headingLevel)) break;
      contents.add(sibling);
    }
  }
  const displayable = "[data-hs-chart], img, svg, video, audio, hr, input, select, textarea";
  if (![...contents].some((node) => node.textContent?.trim() || (node.nodeType === 1 &&
      ((node as Element).matches(displayable) || (node as Element).querySelector(displayable))))) {
    throw new HtmlFragmentError("empty");
  }

  // Keep the ancestors so scoped styles still apply to the selected content.
  let branch = target;
  while (branch !== document.body && branch.parentElement) {
    const parent = branch.parentElement;
    for (const child of [...parent.childNodes]) {
      if (child !== branch && !contents.has(child)) parent.removeChild(child);
    }
    branch = parent;
  }

  for (const element of document.querySelectorAll("*")) {
    for (const name of element.getAttributeNames()) if (/^on/i.test(name)) element.removeAttribute(name);
    if (element.matches("a, area")) {
      if (!element.getAttribute("href")?.startsWith("#")) element.removeAttribute("href");
      element.removeAttribute("xlink:href");
      element.removeAttribute("target");
      element.removeAttribute("download");
    }
  }
}
