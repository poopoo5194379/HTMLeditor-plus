// A srcdoc frame uses its parent's base URL to resolve href="#...".
window.addEventListener("click", (event) => {
  if (event.defaultPrevented || event.button !== 0 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  const link = event.composedPath().find((entry): entry is Element =>
    entry instanceof Element && entry.matches("a[href], area[href]"));
  const fragment = link?.getAttribute("href")?.trim();
  const target = link?.getAttribute("target")?.toLowerCase();
  if (!fragment?.startsWith("#") || link?.hasAttribute("download") || (target && target !== "_self")) return;

  event.preventDefault();
  // Use a same-document URL so native scrolling, history and hashchange still work.
  location.assign("about:srcdoc" + fragment);
});
