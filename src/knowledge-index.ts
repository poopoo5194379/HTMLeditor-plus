import { Component, getAllTags, parseLinktext, TFile, type CachedMetadata, type MetadataCache, type TAbstractFile, type Vault } from "obsidian";
import { isHtmlPath, linkAfterMove, localDocumentLink, readHtmlKnowledge, rewriteHtmlLinks } from "./html-knowledge";

type SearchDocument = { title: string; tags: string[]; text: string; properties: Record<string, unknown>;
  sections: Array<{ id: string; title: string; text: string }> };
type IndexedDocument = SearchDocument & {
  searchableBody: string; searchableProperties: string; searchableSections: Array<{ body: string; title: string }> };
type Entry = ReturnType<typeof readHtmlKnowledge> & IndexedDocument & { path: string; mtime: number; size: number };
export interface SearchResult { file: TFile; title: string; tags: string[]; anchor?: string; excerpt?: string; chapter?: string }
export type KnowledgeScope = "all" | "html" | "markdown";
export type FileReference = { file: TFile; fragment?: string };

export function isKnowledgeFile(file: unknown): file is TFile {
  return file instanceof TFile && (isHtmlPath(file.path) || file.extension.toLowerCase() === "md");
}

function searchable<T extends SearchDocument>(entry: T): T & IndexedDocument {
  return { ...entry, searchableBody: entry.text.toLowerCase(),
    searchableProperties: `${entry.title} ${JSON.stringify(entry.properties)}`.toLowerCase(),
    searchableSections: entry.sections.map(({ text, title }) => ({ body: text.toLowerCase(), title: title.toLowerCase() })) };
}

export class HtmlKnowledgeIndex extends Component {
  private readonly entries = new Map<TFile, Entry>();
  private readonly markdown = new Map<TFile, IndexedDocument>();
  private readonly listeners = new Set<() => void>();
  private pending = Promise.resolve();
  private active = false;
  private markdownStarted = false;

  constructor(private readonly vault: Vault, private readonly metadata: MetadataCache, private readonly updateLinks: () => boolean,
    private readonly onLinkUpdate: (file: TFile) => void) { super(); }

  onload(): void {
    this.active = true;
    this.registerEvent(this.vault.on("create", (file) => this.scheduleRefresh(file)));
    this.registerEvent(this.vault.on("modify", (file) => {
      if (file instanceof TFile && isHtmlPath(file.path)) this.scheduleRefresh(file);
    }));
    this.registerEvent(this.metadata.on("changed", (file, content, cache) => {
      if (this.markdownStarted && file.extension.toLowerCase() === "md") this.updateMarkdown(file, content, cache);
    }));
    this.registerEvent(this.metadata.on("resolved", () => this.notify()));
    this.registerEvent(this.vault.on("delete", (file) => {
      for (const index of [this.entries, this.markdown]) {
        if (file instanceof TFile) index.delete(file);
        else for (const indexed of index.keys()) {
          if (indexed.path.startsWith(file.path + "/")) index.delete(indexed);
        }
      }
      this.notify();
    }));
    this.registerEvent(this.vault.on("rename", (file, oldPath) => {
      this.rename(file, oldPath);
      this.notify();
    }));
    this.enqueue(async () => {
      for (const file of this.vault.getFiles()) if (isHtmlPath(file.path)) await this.refresh(file);
    });
    if (this.markdownStarted) void this.loadMarkdown();
  }

  onunload(): void {
    this.active = false;
    this.markdownStarted = false;
    this.entries.clear();
    this.markdown.clear();
    this.listeners.clear();
  }

  whenReady(): Promise<void> { return this.pending; }

  startMarkdown(): void {
    if (this.markdownStarted) return;
    this.markdownStarted = true;
    if (this.active) void this.loadMarkdown();
  }

  private async loadMarkdown(): Promise<void> {
    for (const file of this.vault.getMarkdownFiles()) {
      if (!this.active) return;
      if (!this.markdown.has(file)) await this.refresh(file);
    }
  }

  properties(file: TFile): Record<string, unknown> | undefined { return this.entries.get(file)?.properties; }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  notify(): void { for (const listener of this.listeners) listener(); }

  private *documents(scope: KnowledgeScope): Iterable<[TFile, IndexedDocument]> {
    if (scope !== "markdown") yield* this.entries;
    if (scope !== "html") yield* this.markdown;
  }

  tags(scope: KnowledgeScope): Array<{ tag: string; count: number }> {
    const counts = new Map<string, number>();
    for (const [, entry] of this.documents(scope)) {
      const observed = new Set<string>();
      for (const tag of entry.tags) {
        const parts = tag.toLowerCase().split("/");
        for (let count = 1; count <= parts.length; count++) observed.add(parts.slice(0, count).join("/"));
      }
      for (const tag of observed) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([tag, count]) => ({ tag, count }));
  }

  outgoing(file: TFile): FileReference[] {
    const html = this.entries.get(file);
    const targets = new Map<string, FileReference>();
    const add = (target: TFile | null, fragment?: string): void => {
      if (!isKnowledgeFile(target)) return;
      targets.set(`${target.path}#${fragment ?? ""}`, { file: target, fragment });
    };
    if (html) {
      for (const { href, navigation } of html.links) {
        if (!navigation) continue;
        const link = localDocumentLink(href, file.path, html.base?.href);
        if (link) add(this.vault.getFileByPath(link.path), link.fragment);
      }
    } else if (file.extension.toLowerCase() === "md") {
      const cache = this.metadata.getFileCache(file);
      for (const { link } of [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]) {
        const { path, subpath } = parseLinktext(link);
        if (path) add(this.metadata.getFirstLinkpathDest(path, file.path), subpath.replace(/^#/, ""));
      }
    }
    return [...targets.values()];
  }

  incoming(file: TFile): FileReference[] {
    const sources = new Map<string, FileReference>();
    for (const [source, entry] of this.entries) {
      if (source !== file && entry.links.some(({ href, navigation }) => navigation &&
          localDocumentLink(href, source.path, entry.base?.href)?.path === file.path)) sources.set(source.path, { file: source });
    }
    for (const [path, targets] of Object.entries(this.metadata.resolvedLinks)) {
      if (!targets[file.path] || path === file.path || !/\.md$/i.test(path)) continue;
      const source = this.vault.getFileByPath(path);
      if (source) sources.set(path, { file: source });
    }
    return [...sources.values()].sort((a, b) => a.file.path.localeCompare(b.file.path));
  }

  search(query: string, scope: KnowledgeScope = "html"): SearchResult[] {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const tags = terms.filter((term) => term.startsWith("#") || term.startsWith("tag:")).map((term) => term.replace(/^(?:tag:)?#?/, ""));
    const words = terms.filter((term) => !term.startsWith("#") && !term.startsWith("tag:"));
    const results: { score: number; result: SearchResult }[] = [];
    for (const [file, entry] of this.documents(scope)) {
      const title = entry.title || file.basename;
      const indexedTags = entry.tags.map((tag) => tag.toLowerCase());
      if (!tags.every((tag) => indexedTags.some((candidate) => candidate === tag || candidate.startsWith(tag + "/")) || !tag)) continue;
      const header = `${file.path.toLowerCase()} ${entry.searchableProperties}`;
      if (!words.every((word) => header.includes(word) || entry.searchableBody.includes(word))) continue;
      let sectionIndex = -1;
      let best = 0;
      for (let index = 0; index < entry.searchableSections.length && words.length; index++) {
        const match = entry.searchableSections[index]!;
        const score = words.reduce((sum, word) => sum + (match.body.includes(word) ? 2 : match.title.includes(word) ? 1 : 0), 0);
        if (score > best) { sectionIndex = index; best = score; }
        if (best === words.length * 2) break;
      }
      const section = entry.sections[sectionIndex];
      const matchedText = section?.text ?? entry.text;
      const excerptStart = Math.max(0, (entry.searchableSections[sectionIndex]?.body ?? entry.searchableBody).indexOf(words[0] ?? "") - 35);
      results.push({ score: words.filter((word) => header.includes(word)).length,
        result: { file, title, tags: entry.tags, anchor: section?.id, chapter: section?.title,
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
    if (!this.active || !isKnowledgeFile(file) || this.vault.getFileByPath(file.path) !== file) {
      this.entries.delete(file);
      this.markdown.delete(file);
      return;
    }
    if (!isHtmlPath(file.path) && !this.markdownStarted) return;
    try {
      const path = file.path;
      const { mtime, size } = file.stat;
      const content = await this.vault.read(file);
      if (this.active && file.path === path && this.vault.getFileByPath(path) === file && file.stat.mtime === mtime && file.stat.size === size) {
        if (isHtmlPath(path)) {
          this.markdown.delete(file);
          this.entries.set(file, { ...searchable(readHtmlKnowledge(content)), path, mtime, size });
          this.notify();
        } else this.updateMarkdown(file, content, this.metadata.getFileCache(file));
      }
    } catch (error) {
      this.entries.delete(file);
      this.markdown.delete(file);
      console.warn("HTMLeditor+: could not index", file.path, error);
    }
  }

  private updateMarkdown(file: TFile, content: string, cache: CachedMetadata | null): void {
    if (!this.active || file.extension.toLowerCase() !== "md" || this.vault.getFileByPath(file.path) !== file) return;
    this.entries.delete(file);
    const properties: Record<string, unknown> = cache?.frontmatter ?? {};
    const headings = cache?.headings ?? [];
    const seen = new Set<string>();
    const sections = headings.flatMap(({ heading, position }, index) => {
      if (seen.has(heading)) return [];
      seen.add(heading);
      return [{ id: heading, title: heading, text: content.slice(position.start.offset, headings[index + 1]?.position.start.offset).replace(/\s+/g, " ") }];
    });
    this.markdown.set(file, searchable({ title: typeof properties.title === "string" ? properties.title : file.basename,
      properties, sections, tags: (cache ? getAllTags(cache) ?? [] : []).map((tag) => tag.replace(/^#/, "")),
      text: content.slice(cache?.frontmatterPosition?.end.offset ?? 0).replace(/\s+/g, " ") }));
    this.notify();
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
    if (!(file instanceof TFile)) moved.set(oldPath, path);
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
          if (item === file) await this.refresh(item);
          continue;
        }
        const indexed = this.entries.get(item);
        const needsCheck = previousPath !== currentPath || !indexed || indexed.path !== previousPath || indexed.base ||
          indexed.size !== item.stat.size || indexed.mtime !== item.stat.mtime || indexed.links.some(({ href }) =>
          linkAfterMove(href, previousPath, currentPath, moved, knownBefore));
        if (!needsCheck || this.vault.getFileByPath(item.path) !== item) continue;
        try {
          const rewrite = (html: string): string => rewriteHtmlLinks(html, previousPath, currentPath, moved, knownBefore);
          const original = await this.vault.read(item);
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
