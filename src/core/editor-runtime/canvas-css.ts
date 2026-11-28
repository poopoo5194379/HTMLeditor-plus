interface ManagedSheet {
  sheet: CSSStyleSheet;
  text: string;
}

const managed = new WeakMap<Document, Map<string, ManagedSheet>>();

export function getManagedCanvasCss(document: Document, id: string): string | null {
  const existing = managed.get(document)?.get(id);
  if (existing) return existing.text;
  return document.querySelector(`style[data-hs-managed-style="${CSS.escape(id)}"]`)?.textContent ?? null;
}

// This stylesheet belongs to the isolated HTML editor canvas. It never
// attaches a style element to the Obsidian interface or the saved markup.
export function setManagedCanvasCss(document: Document, id: string, css: string | null): void {
  const authored = document.querySelector(`style[data-hs-managed-style="${CSS.escape(id)}"]`);
  const entries = managed.get(document) ?? new Map<string, ManagedSheet>();
  managed.set(document, entries);
  const previous = entries.get(id);
  if (css === null) {
    authored?.remove();
    if (previous) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((sheet) => sheet !== previous.sheet);
      entries.delete(id);
    }
    return;
  }
  if (authored && !previous) {
    authored.textContent = css;
    return;
  }
  const sheet = previous?.sheet ?? new CSSStyleSheet();
  sheet.replaceSync(css);
  if (!previous) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  entries.set(id, { sheet, text: css });
}
