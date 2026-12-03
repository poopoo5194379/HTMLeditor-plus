import { Component, TFile, type TAbstractFile, type Vault } from "obsidian";
import { isHtmlPath, linkAfterMove, readHtmlKnowledge, rewriteHtmlLinks } from "./html-knowledge";

type Entry = ReturnType<typeof readHtmlKnowledge> & { searchableBody: string; searchableProperties: string; searchableSections: string[] };
export interface SearchResult { file: TFile; title: string; tags: string[]; anchor?: string; excerpt?: string }

export class HtmlKnowledgeIndex extends Component {
  private readonly entries = new Map<TFile, Entry>();
  private pending = Promise.resolve();
  private active = false;

  constructor(private readonly vault: Vault, private readonly updateLinks: () => boolean,
    private readonly onLinkUpdate: (file: TFile) => void) { super(); }

  onload(): void {
    this.active = true;
    this.registerEvent(this.vault.on("create", (file) => this.scheduleRefresh(file)));
    this.registerEvent(this.vault.on("modify", (file) => this.scheduleRefresh(file)));
    this.registerEvent(this.vault.on("delete", (file) => {
      if (file instanceof TFile) this.entries.delete(file);
      else for (const indexed of this.entries.keys()) {
        if (indexed.path.startsWith(file.path + "/")) this.entries.delete(indexed);
      }
    }));
    this.registerEvent(this.vault.on("rename", (file, oldPath) => this.rename(file, oldPath)));
    this.enqueue(async () => {
      for (const file of this.vault.getFiles()) await this.refresh(file);
    });
  }

  onunload(): void { this.active = false; this.entries.clear(); }

  whenReady(): Promise<void> { return this.pending; }

  search(query: string): SearchResult[] {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const tags = terms.filter((term) => term.startsWith("#") || term.startsWith("tag:")).map((term) => term.replace(/^(?:tag:)?#?/, ""));
    const words = terms.filter((term) => !term.startsWith("#") && !term.startsWith("tag:"));
    const results: { score: number; result: SearchResult }[] = [];
    for (const [file, entry] of this.entries) {
      const title = entry.title || file.basename;
      const indexedTags = entry.tags.map((tag) => tag.toLowerCase());
      if (!tags.every((tag) => indexedTags.some((candidate) => candidate === tag || candidate.startsWith(tag + "/")) || !tag)) continue;
      const header = `${file.path.toLowerCase()} ${entry.searchableProperties}`;
      if (!words.every((word) => header.includes(word) || entry.searchableBody.includes(word))) continue;
      const sectionIndex = words.length ? entry.searchableSections.findIndex((text) => words.every((word) => text.includes(word))) : -1;
      const section = entry.sections[sectionIndex];
      const matchedText = section?.text ?? entry.text;
      const excerptStart = Math.max(0, (entry.searchableSections[sectionIndex] ?? entry.searchableBody).indexOf(words[0] ?? "") - 35);
      results.push({ score: words.filter((word) => header.includes(word)).length,
        result: { file, title, tags: entry.tags, anchor: section?.id,
          excerpt: words.length ? matchedText.slice(excerptStart, excerptStart + 110) : undefined } });
    }
    return results.sort((a, b) => b.score - a.score || a.result.file.path.localeCompare(b.result.file.path)).map(({ result }) => result);
  }

  private enqueue(operation: () => Promise<void>): void {
    this.pending = this.pending.then(async () => {
      if (this.active) await operation();
    }).catch((error: unknown) => console.warn("HTMLeditor+: vault index update failed", error));
  }

  private scheduleRefresh(file: TAbstractFile): void {
    if (file instanceof TFile && isHtmlPath(file.path)) this.enqueue(() => this.refresh(file));
  }

  private async refresh(file: TFile): Promise<void> {
    if (!this.active || !isHtmlPath(file.path) || this.vault.getFileByPath(file.path) !== file) {
      this.entries.delete(file);
      return;
    }
    try {
      const html = await this.vault.cachedRead(file);
      if (this.active && this.vault.getFileByPath(file.path) === file) {
        const entry = readHtmlKnowledge(html);
        this.entries.set(file, { ...entry, searchableBody: entry.text.toLowerCase(),
          searchableProperties: `${entry.title} ${JSON.stringify(entry.properties)}`.toLowerCase(),
          searchableSections: entry.sections.map(({ text }) => text.toLowerCase()) });
      }
    } catch (error) {
      this.entries.delete(file);
      console.warn("HTMLeditor+: could not index", file.path, error);
    }
  }

  private rename(file: TAbstractFile, oldPath: string): void {
    const path = file.path;
    if (!this.updateLinks()) {
      if (file instanceof TFile) this.enqueue(() => this.refresh(file));
      return;
    }
    const files = this.vault.getFiles();
    const priorPaths = new Map<TFile, string>();
    const newPaths = new Map<TFile, string>();
    const moved = new Map<string, string>();
    for (const item of files) {
      const next = item.path;
      const previous = item === file ? oldPath : !(file instanceof TFile) && next.startsWith(path + "/")
        ? oldPath + next.slice(path.length) : next;
      priorPaths.set(item, previous);
      newPaths.set(item, next);
      if (previous !== next) moved.set(previous, next);
    }
    if (!moved.size) return;
    const knownBefore = new Set(priorPaths.values());
    this.enqueue(async () => {
      for (const [item, currentPath] of newPaths) {
        if (!this.active) return;
        const previousPath = priorPaths.get(item)!;
        if (!isHtmlPath(currentPath)) {
          this.entries.delete(item);
          continue;
        }
        const indexed = this.entries.get(item);
        const needsCheck = previousPath !== currentPath || !indexed || indexed.links.some(({ href }) =>
          linkAfterMove(href, previousPath, currentPath, moved, knownBefore));
        if (!needsCheck || this.vault.getFileByPath(item.path) !== item) continue;
        try {
          const rewrite = (html: string): string => rewriteHtmlLinks(html, previousPath, currentPath, moved, knownBefore);
          const original = await this.vault.cachedRead(item);
          const updated = rewrite(original);
          // Rebase onto the latest bytes under the Vault write lock.
          if (this.active && updated !== original && this.vault.getFileByPath(item.path) === item) {
            await this.vault.process(item, (current) => this.active && this.vault.getFileByPath(item.path) === item
              ? current === original ? updated : rewrite(current) : current);
            this.onLinkUpdate(item);
          }
          await this.refresh(item);
        } catch (error) {
          console.warn("HTMLeditor+: could not update an HTML link after a move", item.path, error);
        }
      }
    });
  }
}
