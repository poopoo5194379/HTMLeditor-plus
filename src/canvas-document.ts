import { insertBeforeLastClosingTag } from "./core/domain/document/html-injection";
import { sourceStylesheet } from "./core/shared/document-stylesheet";
import { parseHTML } from "linkedom";
import { parse, serialize } from "parse5";
import postcss, { type ChildNode } from "postcss";
import valueParser from "postcss-value-parser";
import { documentBase, resolveVaultPath, srcsetCandidates } from "./html-paths";
import { injectChartOverrideBootstrap } from "./chart-override-bootstrap";
import { isolateHtmlFragment } from "./html-embed-fragment";
import { addHeadingAnchors } from "./html-knowledge";
import {
  detectRuntimeDependency, RUNTIME_DEPENDENCIES
} from "./core/domain/document/runtime-dependencies";

export interface FileResources {
  read(path: string, limit: number): Promise<Uint8Array | null>;
  vendor(file: string): Promise<Uint8Array | null>;
}

const types: Record<string, string> = {
  css: "text/css", js: "text/javascript", mjs: "text/javascript",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg",
  gif: "image/gif", avif: "image/avif", bmp: "image/bmp", webp: "image/webp", ico: "image/x-icon",
  woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", otf: "font/otf",
  mp4: "video/mp4", webm: "video/webm", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav"
};

const csp = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data:",
  "style-src 'unsafe-inline' data:",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join("; ");

function extension(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}

function vendorFile(url: string): string | undefined {
  const normalized = url.startsWith("//") ? "https:" + url : url;
  const id = detectRuntimeDependency(normalized);
  if (id) return RUNTIME_DEPENDENCIES[id].runtimeUrl.split("/").pop();
  // jsDelivr and unpkg also serve the package's default entry point.
  const match = normalized.match(/^https:\/\/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com)\/(chart\.js|echarts|echarts-wordcloud|d3)(?:@[\w.^~+-]+)?\/?$/i);
  if (!match) return;
  const packageName = match[1]?.toLowerCase();
  return packageName === "chart.js" ? "chart.umd.min.js" : packageName + ".min.js";
}

function toBase64(bytes: Uint8Array): string {
  if ("toBase64" in bytes && typeof bytes.toBase64 === "function") return bytes.toBase64();
  // Keep each chunk divisible by three so only the last chunk needs padding.
  const size = 3 * 8192;
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += size) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + size))));
  }
  return parts.join("");
}

function encode(bytes: Uint8Array, type: string, parameter = ""): string {
  return "data:" + type + parameter + ";base64," + toBase64(bytes);
}

export interface CanvasDocument {
  html: string;
  nestedSrcdoc: boolean;
  legacyDynamicText: boolean;
  issues: string[];
  baseHref?: string;
  dependencies: ReadonlySet<string>;
  interactive: boolean;
  restoreAuthorUrls(value: unknown): unknown;
}

export async function prepareCanvasDocument(
  html: string, path: string, files: FileResources, editor: boolean, fragment?: string
): Promise<CanvasDocument> {
  const document = parseHTML(fragment ? serialize(parse(addHeadingAnchors(html))) : html).document;
  const legacyDynamicText = !fragment && [...document.querySelectorAll("[data-hs-dyn-patches]")].some((anchor) => {
    try {
      const entries: unknown = JSON.parse(anchor.getAttribute("data-hs-dyn-patches") ?? "");
      return !!entries && typeof entries === "object" && Object.values(entries).some((entry) =>
        entry && typeof entry === "object" && !entry.guarded && ("text" in entry || "html" in entry)
      );
    } catch { return false; }
  });
  const baseHref = document.querySelector("head base[href]")?.getAttribute("href") ?? undefined;
  const basePath = documentBase(path, baseHref);
  if (fragment) isolateHtmlFragment(document, fragment);
  const issues = new Set<string>();
  const authorUrls = new Map<string, string>();
  const localFiles = new Map<string, Uint8Array | null>();
  let loadedBytes = 0;
  const decoder = new TextDecoder();
  const usesSrcdoc = (code: string): boolean =>
    /(?:\.\s*srcdoc\s*=|\[\s*["']srcdoc["']\s*\]\s*=|setAttribute\s*\(\s*["']srcdoc["'])/i.test(code);
  let nestedSrcdoc = Boolean(document.querySelector("iframe[srcdoc]"))
    || [...document.querySelectorAll("script:not([src])")].some((script) => usesSrcdoc(script.textContent ?? ""));

  function issue(source: string): void {
    if (issues.size < 16) issues.add(source.slice(0, 220));
  }

  async function readLocal(name: string): Promise<Uint8Array | null> {
    if (localFiles.has(name)) return localFiles.get(name) ?? null;
    const limit = Math.min(16 * 1024 ** 2, 32 * 1024 ** 2 - loadedBytes);
    const bytes = limit > 0 && localFiles.size < 160 ? await files.read(name, limit) : null;
    if (bytes) loadedBytes += bytes.length;
    localFiles.set(name, bytes);
    return bytes;
  }

  async function resource(reference: string, base: string | null, as?: "script"): Promise<string | null> {
    const value = reference.trim();
    if (!value || value.startsWith("#") || /^data:/i.test(value)) return value;

    if (as === "script") {
      const file = vendorFile(value);
      if (file) {
        const bytes = await files.vendor(file);
        if (bytes) return encode(bytes, "text/javascript");
      }
    }

    const target = base !== null && resolveVaultPath(value, base);
    const type = target && types[extension(target.path)];
    if (!target || !type || (as === "script" && type !== "text/javascript")
) {
      issue(value);
      return null;
    }
    const bytes = await readLocal(target.path);
    if (!bytes) {
      issue(value);
      return null;
    }
    if (as === "script" && !nestedSrcdoc) nestedSrcdoc = usesSrcdoc(decoder.decode(bytes));
    const encoded = encode(bytes, type, ";sierra=" + authorUrls.size) + target.fragment;
    authorUrls.set(encoded, reference);
    return encoded;
  }

  async function rewriteValue(css: string, base: string | null): Promise<string> {
    const parsed = valueParser(css);
    const urls: Array<{ original: string; replace(next: string): void }> = [];
    parsed.walk((node) => {
      if (node.type !== "function" || node.value.toLowerCase() !== "url") return;
      const value = node.nodes[0];
      if (!value) return false;
      urls.push({
        original: value.value,
        replace: (next) => { node.nodes = [{ ...value, type: "string", value: next, quote: '"' }]; }
      });
      return false;
    });
    for (const url of urls) {
      const resolved = await resource(url.original, base);
      url.replace(resolved ?? "data:,");
    }
    return parsed.toString();
  }

  async function stylesheet(reference: string, base: string | null, parents: string[]): Promise<string | null> {
    const file = base !== null && resolveVaultPath(reference, base);
    if (!file || extension(file.path) !== "css" || parents.includes(file.path) || parents.length >= 12) {
      issue(reference);
      return null;
    }
    const bytes = await readLocal(file.path);
    if (!bytes) {
      issue(reference);
      return null;
    }
    return rewriteCss(decoder.decode(bytes), file.path, [...parents, file.path]);
  }

  async function inlineImport(rule: postcss.AtRule, base: string | null, parents: string[]): Promise<void> {
    const tokens = valueParser(rule.params).nodes.filter((token) => token.type !== "space" && token.type !== "comment");
    const source = tokens.shift();
    const name = source?.type === "string" ? source.value :
      source?.type === "function" && source.value.toLowerCase() === "url" ? source.nodes[0]?.value : undefined;
    const css = name && await stylesheet(name, base, parents);
    if (!css) {
      rule.remove();
      return;
    }
    let nodes: ChildNode[];
    try { nodes = postcss.parse(css).nodes; } catch {
      issue(name);
      rule.remove();
      return;
    }
    const layer = tokens[0];
    if (layer?.value.toLowerCase() === "layer" && (layer.type === "word" || layer.type === "function")) tokens.shift();
    const supports = tokens[0];
    if (supports?.value.toLowerCase() === "supports" && supports.type === "function") tokens.shift();
    const mediaStart = tokens[0]?.sourceIndex;
    if (mediaStart !== undefined) nodes = [postcss.atRule({ name: "media", params: rule.params.slice(mediaStart), nodes })];
    if (supports?.type === "function" && supports.value.toLowerCase() === "supports") {
      const condition = valueParser.stringify(supports.nodes);
      nodes = [postcss.atRule({ name: "supports", params: condition.startsWith("(") ? condition : "(" + condition + ")", nodes })];
    }
    if (layer?.value.toLowerCase() === "layer" && (layer.type === "word" || layer.type === "function")) {
      nodes = [postcss.atRule({ name: "layer", params: layer.type === "function" ? valueParser.stringify(layer.nodes) : "", nodes })];
    }
    rule.replaceWith(...nodes);
  }
  async function rewriteCss(css: string, base: string | null, parents: string[] = []): Promise<string> {
    let root: postcss.Root;
    try { root = postcss.parse(css); } catch {
      issue((base ?? path) + " (CSS)");
      return css;
    }
    const declarations: postcss.Declaration[] = [];
    const imports: postcss.AtRule[] = [];
    root.walkDecls((node) => { if (/url\(/i.test(node.value)) declarations.push(node); });
    root.walkAtRules(/^import$/i, (node) => { imports.push(node); });
    for (const node of declarations) node.value = await rewriteValue(node.value, base);
    for (const node of imports) await inlineImport(node, base, parents);
    return root.toString();
  }

  async function rewriteSrcset(value: string): Promise<string> {
    // URLs may contain commas (notably data: URLs). Read the URL token first,
    // then consume its optional descriptor through the next separator.
    const candidates: string[] = [];
    for (const { url, descriptor } of srcsetCandidates(value)) {
      const resolved = await resource(url, basePath);
      if (resolved) candidates.push(resolved + (descriptor ? " " + descriptor : ""));
    }
    return candidates.join(", ");
  }

  for (const node of document.querySelectorAll("base, meta[http-equiv], script[data-hs-chart-runtime]")) {
    if (node.localName !== "meta" || /^(content-security-policy|refresh)$/i.test(node.getAttribute("http-equiv") ?? "")) {
      node.remove();
    }
  }

  for (const frame of document.querySelectorAll("iframe[srcdoc][src]")) frame.removeAttribute("src");

  const assets = [
    ["script[src], img[src], input[type=image][src], audio[src], video[src], source[src], track[src]", "src"],
    ["video[poster]", "poster"],
    ["link[rel~=stylesheet][href]", "href"],
    ["image[href], use[href]", "href"],
    ["image[xlink\\:href], use[xlink\\:href]", "xlink:href"],
    ["img[srcset], source[srcset]", "srcset"],
    ["iframe[src]:not([srcdoc]), frame[src], link[rel~=preconnect], link[rel~=prefetch], link[rel~=dns-prefetch]", "disabled"]
  ] as const;
  const found = new Set<string>();
  for (const [selector, attribute] of assets) {
    for (const node of document.querySelectorAll(selector)) {
      if (attribute === "disabled") {
        const reference = node.getAttribute("src") ?? node.getAttribute("href");
        if (reference) issue(reference);
        node.remove();
        continue;
      }
      const reference = node.getAttribute(attribute);
      if (!reference) continue;
      const script = node.localName === "script";
      const isStylesheet = node.localName === "link";
      if (isStylesheet) {
        const css = await stylesheet(reference, basePath, []);
        if (css !== null) {
          const inline = sourceStylesheet(document, css);
          const media = node.getAttribute("media");
          if (media) inline.setAttribute("media", media);
          node.replaceWith(inline);
        } else node.remove();
        continue;
      }
      if (script) {
        const vendor = vendorFile(reference);
        if (vendor) found.add(vendor);
      }
      const next = attribute === "srcset" ? await rewriteSrcset(reference) :
        await resource(reference, basePath, script ? "script" : undefined);
      if (!next) {
        if (script) node.remove();
        else node.removeAttribute(attribute);
        continue;
      }
      node.setAttribute(attribute, next);
      node.removeAttribute("integrity");
      node.removeAttribute("crossorigin");
    }
  }

  for (const style of document.querySelectorAll("style")) {
    style.textContent = await rewriteCss(style.textContent ?? "", basePath);
  }
  for (const node of document.querySelectorAll("[style]")) {
    const style = node.getAttribute("style") ?? "";
    if (/url\(/i.test(style)) node.setAttribute("style", await rewriteValue(style, basePath));
  }

  const head = document.head;
  if (!editor && !fragment) {
    head.append(sourceStylesheet(document, `
      ::highlight(he-find) { background: #ffe28a; color: #241e0d; }
      ::highlight(he-current) { background: #ff9a45; color: #241e0d; text-decoration: underline; }
    `));
  }
  const builtInCharts = Boolean(document.querySelector("[data-hs-chart]"));
  const meta = document.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", fragment
    ? csp.replace("script-src 'unsafe-inline' 'unsafe-eval' data:", builtInCharts ? "script-src data:" : "script-src 'none'")
    : csp);
  head.prepend(meta);
  // Package fixed, offline script references in the source text before the
  // document is loaded. The Obsidian view never inserts executable DOM nodes.
  async function packagedScript(name: string): Promise<string> {
    const bytes = await files.vendor(name);
    if (!bytes) throw new Error("Missing packaged resource: " + name);
    return '<script src="' + encode(bytes, "text/javascript") + '"></script>';
  }

  const startScripts: string[] = [];
  if (!fragment) startScripts.push(await packagedScript("fragment-navigation.js"));
  const hasWordCloud = found.has("echarts-wordcloud.min.js");
  if (!found.has("echarts.min.js") && (builtInCharts || (!fragment && (editor || hasWordCloud || /\becharts\s*\.\s*init\s*\(/.test(html))))) {
    startScripts.push(await packagedScript("echarts.min.js"));
  }
  if (editor) startScripts.push(await packagedScript("editor.js"));
  // Avoid adding scripts to Markdown fragments (their script policy is stricter).
  if (!fragment && (document.querySelector("[data-hs-text-override]")
      || (!editor && document.querySelector("[data-hs-dyn-patches]")))) {
    if (!editor) meta.setAttribute("data-hs-reading-overrides", "");
    startScripts.push(await packagedScript("read-overrides.js"));
  }

  function restoreAuthorUrls(value: unknown): unknown {
    if (typeof value === "string" && value.includes(";sierra=")) {
      let restored = value;
      for (const [rendered, original] of authorUrls) restored = restored.replaceAll(rendered, () => original);
      return restored;
    }
    if (Array.isArray(value)) return value.map(restoreAuthorUrls);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, restoreAuthorUrls(child)]));
    }
    return value;
  }

  const preview = !editor && builtInCharts ? await packagedScript("chart-preview.js") : "";
  const source = document.documentElement.outerHTML.replace(meta.outerHTML, () => meta.outerHTML + startScripts.join(""));
  const rendered = "<!doctype html>\n" + insertBeforeLastClosingTag(source, "body", preview);
  return {
    html: editor || fragment ? rendered : injectChartOverrideBootstrap(rendered),
    nestedSrcdoc,
    legacyDynamicText,
    issues: [...issues],
    baseHref,
    dependencies: new Set(localFiles.keys()),
    interactive: builtInCharts,
    restoreAuthorUrls
  };
}
