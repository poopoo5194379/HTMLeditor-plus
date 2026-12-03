import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";

const dataId = "obsidian-frontmatter";
const htmlExtension = /\.html?$/i;
const documentExtension = /\.(?:html?|md)$/i;
const excludedText = new Set(["script", "style", "template", "noscript", "svg"]);
const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);

export type HtmlProperties = Record<string, unknown>;
export type PropertyBlock = { properties: HtmlProperties; invalid: boolean };
type EditableSpan = { start: number; end: number };
export type HtmlAnchor = { label: string; id: string };
type Link = { href: string; range: EditableSpan };

export function isHtmlPath(path: string): boolean { return htmlExtension.test(path); }

function element(node: Html.Node): node is Html.Element { return "tagName" in node; }
function attr(node: Html.Element, name: string): string | undefined {
  return node.attrs.find((attr) => attr.name === name)?.value;
}

function* descendants(node: Html.Node): Generator<Html.Node> {
  if (element(node) && excludedText.has(node.tagName) && node.tagName !== "script") return;
  yield node;
  if ((element(node) && node.tagName === "script") || !("childNodes" in node)) return;
  for (const child of node.childNodes) yield* descendants(child);
}

function text(node: Html.Node): string {
  if (node.nodeName === "#text" && "value" in node) return node.value;
  if ((element(node) && excludedText.has(node.tagName)) || !("childNodes" in node)) return "";
  return node.childNodes.map(text).join(" ");
}

function compact(value: string): string { return value.replace(/\s+/g, " ").trim(); }

export function parseProperties(json: string): HtmlProperties | null {
  try {
    const data: unknown = JSON.parse(json);
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    const nested = (value: unknown): boolean => value !== null && typeof value === "object"
      && Object.entries(value).some(([key, child]) => unsafeKeys.has(key) || nested(child));
    return nested(data) ? null : data as HtmlProperties;
  } catch { return null; }
}

function metadata(document: Html.Document): PropertyBlock & { range?: EditableSpan } {
  const blocks = [...descendants(document)].filter((node): node is Html.Element =>
    element(node) && node.tagName === "script" && attr(node, "id") === dataId);
  const block = blocks[0];
  if (!block) return { properties: {}, invalid: false };
  const location = block.sourceCodeLocation;
  if (blocks.length !== 1 || attr(block, "type")?.toLowerCase() !== "application/json"
    || !location?.startTag || !location.endTag) return { properties: {}, invalid: true };
  const properties = parseProperties(block.childNodes.map(text).join(""));
  return properties ? { properties, invalid: false,
    range: { start: location.startTag.endOffset, end: location.endTag.startOffset } } : { properties: {}, invalid: true };
}

export function readHtmlProperties(source: string): PropertyBlock {
  const { properties, invalid } = metadata(parse(source, { sourceCodeLocationInfo: true }));
  return { properties, invalid };
}

export function writeHtmlProperties(source: string, properties: HtmlProperties): string | null {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const current = metadata(document);
  if (current.invalid) return null;
  if (JSON.stringify(properties) === JSON.stringify(current.properties)) return source;
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const json = JSON.stringify(properties, null, 2).replaceAll("<", "\\u003c").replaceAll("\n", eol);
  const payload = eol + json + eol;
  if (current.range) return source.slice(0, current.range.start) + payload + source.slice(current.range.end);
  const script = `<script type="application/json" id="${dataId}">${payload}</script>`;
  const html = document.childNodes.find((node) => element(node) && node.tagName === "html");
  const head = html && element(html) ? html.childNodes.find((node) => element(node) && node.tagName === "head") : undefined;
  const headStart = head && element(head) ? head.sourceCodeLocation?.startTag?.endOffset : undefined;
  const htmlStart = html && element(html) ? html.sourceCodeLocation?.startTag?.endOffset : undefined;
  const doctype = document.childNodes.find((node) => node.nodeName === "#documentType");
  const offset = headStart ?? htmlStart ?? doctype?.sourceCodeLocation?.endOffset ?? (source.startsWith("\uFEFF") ? 1 : 0);
  // A script before the first body content naturally enters the implied head of an HTML fragment.
  return source.slice(0, offset) + eol + script + eol + source.slice(offset);
}

function anchorId(node: Html.Element): string | undefined {
  const id = attr(node, "id") || (node.tagName === "a" ? attr(node, "name") : undefined);
  return id && !/[\r\n]/.test(id) ? id : undefined;
}

function linkAt(source: string, node: Html.Element): Link | undefined {
  if (node.tagName !== "a" && node.tagName !== "area") return;
  if (attr(node, "download") !== undefined) return;
  const location = node.sourceCodeLocation?.attrs?.href;
  const href = attr(node, "href");
  if (!location || !href) return;
  const raw = source.slice(location.startOffset, location.endOffset);
  const syntax = /^href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))$/i.exec(raw);
  if (!syntax) return;
  const original = syntax[1] ?? syntax[2] ?? syntax[3]!;
  const end = location.endOffset - Number(syntax[1] !== undefined || syntax[2] !== undefined);
  return { href, range: { start: end - original.length, end } };
}

export function readHtmlKnowledge(source: string) {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const { properties, invalid } = metadata(document);
  const html = document.childNodes.find((node): node is Html.Element => element(node) && node.tagName === "html");
  const body = html?.childNodes.find((node) => element(node) && node.tagName === "body");
  const head = html?.childNodes.find((node): node is Html.Element => element(node) && node.tagName === "head");
  const titleNode = head?.childNodes.find((node) => element(node) && node.tagName === "title");
  const definesBase = head?.childNodes.some((node) => element(node) && node.tagName === "base" && attr(node, "href") !== undefined);
  const links: Link[] = [];
  const anchors: HtmlAnchor[] = [];
  const anchorIds = new Set<string>();
  const sections: { id: string; text: string[] }[] = [];
  let section: { id: string; text: string[] } | undefined;
  for (const node of body ? descendants(body) : []) {
    if (element(node)) {
      const link = definesBase ? undefined : linkAt(source, node);
      if (link) links.push(link);
      const id = anchorId(node);
      if (id && !anchorIds.has(id)) {
        anchorIds.add(id);
        const label = /^h[1-6]$/.test(node.tagName) ? compact(text(node)) || id : id;
        anchors.push({ id, label });
        if (/^h[1-6]$/.test(node.tagName) || ["main", "section", "article"].includes(node.tagName)) {
          section = { id, text: [] };
          sections.push(section);
        }
      }
    } else if (section && node.nodeName === "#text" && "value" in node) section.text.push(node.value);
  }
  const title = typeof properties.title === "string" ? properties.title.trim() : "";
  const rawTags = Array.isArray(properties.tags) ? properties.tags : typeof properties.tags === "string" ? [properties.tags] : [];
  const tags = rawTags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean);
  return { properties, invalid, title: title || (titleNode && compact(text(titleNode))) || "", tags, anchors,
    text: body ? compact(text(body)) : "", links,
    sections: sections.map(({ id, text }) => ({ id, text: compact(text.join(" ")) })) };
}

export function localDocumentLink(href: string, sourcePath: string): { path: string; fragment: string } | null {
  const reference = href.trim();
  if (!reference || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(reference)) return null;
  const [rawPath] = reference.split(/[?#]/, 1);
  let name: string;
  try { name = decodeURIComponent(rawPath ?? ""); } catch { return null; }
  if (!documentExtension.test(name) || /[\\:\x00-\x1f]/.test(name) || name.startsWith("//")) return null;
  const parts = name.startsWith("/") ? [] : sourcePath.split("/").slice(0, -1);
  for (const part of name.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else {
      if (part.startsWith(".")) return null;
      parts.push(part);
    }
  }
  const hash = reference.indexOf("#");
  return { path: parts.join("/"), fragment: hash === -1 ? "" : reference.slice(hash + 1) };
}

function encodedPath(path: string): string {
  return path.split("/").map((part) => encodeURIComponent(part).replaceAll("'", "%27")).join("/");
}

function relativeHref(path: string, sourcePath: string): string {
  const parent = sourcePath.split("/").slice(0, -1);
  const target = path.split("/");
  let shared = 0;
  while (shared < parent.length && shared < target.length - 1 && parent[shared] === target[shared]) shared++;
  return "../".repeat(parent.length - shared) + encodedPath(target.slice(shared).join("/"));
}

export function linkAfterMove(href: string, oldSource: string, newSource: string,
  moved: ReadonlyMap<string, string>, knownBefore: ReadonlySet<string>): string | null {
  const target = localDocumentLink(href, oldSource);
  if (!target || !knownBefore.has(target.path)) return null;
  const nextTarget = moved.get(target.path) ?? target.path;
  if (nextTarget === target.path && (newSource === oldSource || href.trimStart().startsWith("/"))) return null;
  if (localDocumentLink(href, newSource)?.path === nextTarget) return null;
  const reference = href.trim();
  const wasRelative = reference.startsWith("./");
  const path = reference.startsWith("/") ? "/" + encodedPath(nextTarget) : relativeHref(nextTarget, newSource);
  const prefix = wasRelative && !path.startsWith("../") ? "./" : "";
  return prefix + path;
}

export function rewriteHtmlLinks(source: string, oldSource: string, newSource: string,
  moved: ReadonlyMap<string, string>, knownBefore: ReadonlySet<string>): string {
  let next = source;
  const links = readHtmlKnowledge(source).links.sort((first, second) => second.range.start - first.range.start);
  for (const { href, range } of links) {
    const path = linkAfterMove(href, oldSource, newSource, moved, knownBefore);
    if (!path) continue;
    const raw = source.slice(range.start, range.end);
    // Skip character entities while locating a literal separator, including encoded separators.
    const tokens = /&(?:#x[\da-f]+;?|#\d+;?|[a-z][\da-z]*;)|[?#]/ig;
    const separator = [...raw.matchAll(tokens)].find(([token]) => /^[?#]$|^&(?:#0*(?:35|63);?|#x0*(?:23|3f);?|num;|quest;)$/i.test(token));
    const tail = separator ? raw.slice(separator.index) : raw.match(/\s*$/)?.[0] ?? "";
    next = next.slice(0, range.start) + (raw.match(/^\s*/)?.[0] ?? "") + path + tail + next.slice(range.end);
  }
  return next;
}
