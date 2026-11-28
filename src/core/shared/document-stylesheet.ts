// This edits an inert HTML source tree. The stylesheet is serialized with
// the author document for rendering in the isolated canvas or a browser.
export function sourceStylesheet(document: Document, css: string): HTMLStyleElement {
  const Parser = document.defaultView!.DOMParser;
  const parsed = new Parser().parseFromString("<html><head><style></style></head><body></body></html>", "text/html");
  const stylesheet = document.importNode(parsed.querySelector("style")!, false);
  stylesheet.textContent = css.replace(/<\/style/gi, "<\\/style");
  return stylesheet;
}
