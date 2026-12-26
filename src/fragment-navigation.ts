import { installReader } from "./reader-search";

(() => {
  // The packaged script runs first in the sandbox, before author scripts.
  const channel = new MessageChannel();
  const send = channel.port1.postMessage.bind(channel.port1);
  const assign = location.assign.bind(location);
  window.parent.postMessage({ source: "html-editor-plus-navigation" }, "*", [channel.port2]);

  function reveal(fragment: string): void {
    if (!fragment) return;
    const url = location.href.split("#", 1)[0] + "#" + fragment;
    if (location.href !== url) assign(url);
    else {
      let id: string;
      try { id = decodeURIComponent(fragment); } catch { id = fragment; }
      document.getElementById(id)?.scrollIntoView();
    }
  }

  let search: ReturnType<typeof installReader> | undefined;
  channel.port1.onmessage = ({ data }) => {
    if (data?.type === "reader") {
      search ??= installReader(send);
      return;
    }
    if (data?.type === "search" && typeof data.query === "string") {
      if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", () => search?.(data.query, data.step), { once: true });
      } else search?.(data.query, data.step);
      return;
    }
    if (typeof data !== "string") return;
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => reveal(data), { once: true });
    else reveal(data);
  };

  window.addEventListener("click", (event) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 || event.altKey || event.shiftKey) return;

    const link = event.composedPath().find((entry): entry is Element =>
      entry instanceof Element && entry.matches("a[href], area[href]"));
    const href = link?.getAttribute("href")?.trim();
    const target = link?.getAttribute("target")?.toLowerCase();
    if (!href || link?.hasAttribute("download") || (target && !["_self", "_blank"].includes(target))) return;

    const newTab = event.ctrlKey || event.metaKey || target === "_blank";
    if (href.startsWith("#")) {
      if (newTab) return;
      event.preventDefault();
      // Use the frame URL so a local hash never resolves against Obsidian's base URL.
      if (href === "#") assign(location.href.split("#", 1)[0] + href);
      else reveal(href.slice(1));
      return;
    }
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return;
    let path: string;
    try { path = decodeURIComponent(href.split(/[?#]/, 1)[0] ?? ""); } catch { return; }
    if (!/\.(?:html?|md)$/i.test(path)) return;
    event.preventDefault();
    send({ href, newTab });
  });
})();
