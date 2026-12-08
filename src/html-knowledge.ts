import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { documentBase, encodeVaultPath, relativeVaultHref, resolveVaultPath, srcsetCandidates } from "./html-paths";

const dataId = "obsidian-frontmatter";
const htmlExtension = /\.html?$/i;
const documentExtension = /\.(?:html?|md)$/i;
const excludedText = new Set(["script", "style", "template", "noscript", "svg"]);
const blockText = new Set("address article aside blockquote br dd div dl dt figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table td th tr ul".split(" "));
const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);

export type HtmlProperties = Record<string, unknown>;
export type PropertyBlock = { properties: HtmlProperties; invalid: boolean };
type EditableSpan = { start: number; end: number };
export type HtmlAnchor = { label: string; id: string; trail?: string; generated?: boolean };
type Link = { href: string; range: EditableSpan; navigation?: boolean };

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
  const content = node.childNodes.map(text).join("");
  return element(node) && blockText.has(node.tagName) ? " " + content + " " : content;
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

function urlAt(source: string, node: Html.Element, name: string): Link | undefined {
  const location = node.sourceCodeLocation?.attrs?.[name];
  const href = attr(node, name);
  if (!location || !href) return;
  const raw = source.slice(location.startOffset, location.endOffset);
  const syntax = /^[^\s=]+\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))$/i.exec(raw);
  if (!syntax) return;
  const original = syntax[1] ?? syntax[2] ?? syntax[3]!;
  const end = location.endOffset - Number(syntax[1] !== undefined || syntax[2] !== undefined);
  return { href, range: { start: end - original.length, end } };
}

function urlAttributes(node: Html.Element): string[] {
  switch (node.tagName) {
    case "a": case "area": return attr(node, "download") === undefined ? ["href"] : [];
    case "link": return /(?:^|\s)stylesheet(?:\s|$)/i.test(attr(node, "rel") ?? "") ? ["href"] : [];
    case "img": case "source": return ["src", "srcset"];
    case "script": case "audio": case "track": return ["src"];
    case "video": return ["src", "poster"];
    default: return [];
  }
}

function documentParts(document: Html.Document) {
  const html = document.childNodes.find((node): node is Html.Element => element(node) && node.tagName === "html");
  const body = html?.childNodes.find((node): node is Html.Element => element(node) && node.tagName === "body");
  const head = html?.childNodes.find((node): node is Html.Element => element(node) && node.tagName === "head");
  return { head, body };
}

function documentHeadings(body?: Html.Element): Map<Html.Element, HtmlAnchor> {
  const nodes = body ? [...descendants(body)].filter(element) : [];
  const reserved = new Set(nodes.map(anchorId));
  const result = new Map<Html.Element, HtmlAnchor>();
  const parents: Array<{ level: number; label: string }> = [];
  for (const node of nodes) {
    if (!/^h[1-6]$/.test(node.tagName)) continue;
    const level = Number(node.tagName[1]);
    while (parents.length && parents.at(-1)!.level >= level) parents.pop();
    const label = compact(text(node));
    const explicit = anchorId(node);
    const generated = !explicit && attr(node, "id") === undefined && Boolean(node.sourceCodeLocation?.startTag);
    let id = explicit;
    if (generated) {
      const slug = "he-section-" + (label.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 64) || level);
      id = slug;
      for (let suffix = 2; reserved.has(id); suffix++) id = slug + "-" + suffix;
      reserved.add(id);
    }
    const trail = parents.map((parent) => parent.label).join(" / ");
    if (id) result.set(node, { id, label: label || id, ...(trail ? { trail } : {}), ...(generated ? { generated } : {}) });
    if (label) parents.push({ level, label });
  }
  return result;
}

export function addHeadingAnchors(source: string, only?: string): string {
  if (!/<h[1-6][\s>]/i.test(source)) return source;
  const { body } = documentParts(parse(source, { sourceCodeLocationInfo: true }));
  const edits: Array<{ offset: number; value: string }> = [];
  for (const [node, anchor] of documentHeadings(body)) {
    if (anchor.generated && (!only || anchor.id === only)) {
      edits.push({ offset: node.sourceCodeLocation!.startTag!.endOffset - 1, value: ` id="${anchor.id}"` });
    }
  }
  if (!edits.length) return source;
  const chunks: string[] = [];
  let offset = 0;
  for (const edit of edits.sort((a, b) => a.offset - b.offset)) {
    chunks.push(source.slice(offset, edit.offset), edit.value);
    offset = edit.offset;
  }
  return chunks.join("") + source.slice(offset);
}

export function readHtmlKnowledge(source: string) {
  const document = parse(source, { sourceCodeLocationInfo: true });
  const { properties, invalid } = metadata(document);
  const { head, body } = documentParts(document);
  const titleNode = head?.childNodes.find((node) => element(node) && node.tagName === "title");
  const baseNode = head?.childNodes.find((node): node is Html.Element => element(node) && node.tagName === "base" && attr(node, "href") !== undefined);
  const base = baseNode && urlAt(source, baseNode, "href");
  const links: Link[] = [];
  const anchors: HtmlAnchor[] = [];
  const anchorIds = new Set<string>();
  const headings = documentHeadings(body);
  const sections: { id: string; title: string; text: string[] }[] = [];
  const bodyText: string[] = [];
  let section: (typeof sections)[number] | undefined;
  const pushText = (value: string): void => { bodyText.push(value); section?.text.push(value); };
  const visit = (node: Html.Node, inBody: boolean): void => {
    if (element(node)) {
      for (const name of urlAttributes(node)) {
        const url = urlAt(source, node, name);
        if (!url) continue;
        if (name !== "srcset") links.push({ ...url, navigation: node.tagName === "a" || node.tagName === "area" });
        else {
          const parsed = srcsetCandidates(url.href);
          const raw = srcsetCandidates(source.slice(url.range.start, url.range.end));
          if (parsed.length === raw.length) for (const [index, token] of raw.entries()) {
            const start = url.range.start + token.start;
            links.push({ href: parsed[index]!.url, range: { start, end: start + token.url.length } });
          }
        }
      }
      if (excludedText.has(node.tagName)) return;
      const heading = headings.get(node);
      const id = heading?.id ?? (inBody ? anchorId(node) : undefined);
      const block = inBody && blockText.has(node.tagName);
      if (block) pushText(" ");
      if (/^h[1-6]$/.test(node.tagName)) section = undefined;
      if (id && !anchorIds.has(id)) {
        anchorIds.add(id);
        const info = heading ?? { id, label: id };
        anchors.push(info);
        if (heading || (!section && ["main", "section", "article"].includes(node.tagName))) {
          section = { id, title: [info.trail, info.label].filter(Boolean).join(" / "), text: [] };
          sections.push(section);
        }
      }
      for (const child of node.childNodes) visit(child, inBody);
      if (block) pushText(" ");
    } else if (inBody && node.nodeName === "#text" && "value" in node) pushText(node.value);
  };
  if (head) visit(head, false);
  if (body) visit(body, true);
  const title = typeof properties.title === "string" ? properties.title.trim() : "";
  const rawTags = Array.isArray(properties.tags) ? properties.tags : typeof properties.tags === "string" ? [properties.tags] : [];
  const tags = rawTags.filter((tag): tag is string => typeof tag === "string").map((tag) => tag.trim().replace(/^#/, "")).filter(Boolean);
  return { properties, invalid, title: title || (titleNode && compact(text(titleNode))) || "", tags, anchors,
    text: compact(bodyText.join("")), links, base,
    sections: sections.map(({ id, title, text }) => ({ id, title, text: compact(text.join("")) })) };
}

export function localDocumentLink(href: string, sourcePath: string, baseHref?: string): { path: string; fragment: string } | null {
  const base = documentBase(sourcePath, baseHref);
  const target = base !== null && resolveVaultPath(href, base);
  return target && documentExtension.test(target.path) ? { path: target.path, fragment: target.fragment.slice(1) } : null;
}

export function makeDocumentHref(target: string, sourcePath: string, fragment = "", baseHref?: string): string | null {
  const base = documentBase(sourcePath, baseHref);
  if (base === null || !documentExtension.test(target)) return null;
  return (target === sourcePath && base === sourcePath && fragment ? "" : relativeVaultHref(target, base)) + (fragment ? "#" + encodeURIComponent(fragment) : "");
}

function relocated(path: string, moves: ReadonlyMap<string, string>): string {
  let prefix = path.endsWith("/") ? path.slice(0, -1) : path;
  while (prefix) {
    const match = moves.get(prefix);
    if (match) return match + path.slice(prefix.length);
    prefix = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
  }
  return path;
}

function formatHref(path: string, base: string, previous: string): string {
  const authored = previous.trim();
  if (authored.startsWith("/") || !path) return "/" + encodeVaultPath(path);
  const relative = relativeVaultHref(path, base);
  return authored.startsWith("./") && !relative.startsWith(".") ? "./" + relative : relative;
}

export function linkAfterMove(href: string, oldSource: string, newSource: string,
  moved: ReadonlyMap<string, string>, knownBefore: ReadonlySet<string>): string | null {
  const target = resolveVaultPath(href, oldSource);
  if (!target || !knownBefore.has(target.path)) return null;
  const nextTarget = relocated(target.path, moved);
  if (nextTarget === target.path && (newSource === oldSource || href.trimStart().startsWith("/"))) return null;
  return resolveVaultPath(href, newSource)?.path === nextTarget ? null : formatHref(nextTarget, newSource, href);
}

export function rewriteHtmlLinks(source: string, oldSource: string, newSource: string,
  moved: ReadonlyMap<string, string>, knownBefore: ReadonlySet<string>): string {
  const { base, links } = readHtmlKnowledge(source);
  const oldBase = documentBase(oldSource, base?.href);
  if (oldBase === null) return source;
  const nextBase = base ? relocated(oldBase, moved) : newSource;
  const edits = links.flatMap(({ href, range }) => {
    const path = linkAfterMove(href, oldBase, nextBase, moved, knownBefore);
    return path === null ? [] : [{ path, range }];
  });
  if (base && documentBase(newSource, base.href) !== nextBase) {
    edits.push({ range: base.range, path: formatHref(nextBase, newSource, base.href) });
  }
  let next = source;
  for (const { path, range } of edits.sort((first, second) => second.range.start - first.range.start)) {
    const raw = source.slice(range.start, range.end);
    // Skip character entities while locating a literal separator, including encoded separators.
    const tokens = /&(?:#x[\da-f]+;?|#\d+;?|[a-z][\da-z]*;)|[?#]/ig;
    const separator = [...raw.matchAll(tokens)].find(([token]) => /^[?#]$|^&(?:#0*(?:35|63);?|#x0*(?:23|3f);?|num;|quest;)$/i.test(token));
    const tail = separator ? raw.slice(separator.index) : raw.match(/\s*$/)?.[0] ?? "";
    next = next.slice(0, range.start) + (raw.match(/^\s*/)?.[0] ?? "") + path + tail + next.slice(range.end);
  }
  return next;
}
