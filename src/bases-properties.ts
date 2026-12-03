import { Component, type CachedMetadata } from "obsidian";
import { readHtmlProperties } from "./html-knowledge";

type Parser = (context: { content: string }) => CachedMetadata | null;
type ParserApi = { registerMetadataParser(extension: string, parser: Parser): () => void };
type Registration = { apiVersion: string; isRevoked: boolean; api: ParserApi };
type PluginRegistry = { __obsidianLib?: { pluginApiRegistry?: { value?: { records?: Record<string, Registration[]> } } } };

export class BasesProperties extends Component {
  private active = false;
  private api?: ParserApi;
  private unregister?: () => void;

  constructor(private readonly enabled: () => boolean) { super(); }

  onload(): void {
    this.active = true;
    this.sync();
    this.registerInterval(window.setInterval(() => this.sync(), 1000));
  }

  onunload(): void {
    this.active = false;
    this.stop();
  }

  sync(): void {
    if (!this.active) return;
    const entries = this.enabled() ? (window as PluginRegistry).__obsidianLib?.pluginApiRegistry?.value?.records?.["advanced-metadata-cache"] : undefined;
    const api = (Array.isArray(entries) ? entries : []).find((entry) => {
      if (typeof entry?.apiVersion !== "string" || typeof entry.api?.registerMetadataParser !== "function") return false;
      const [major, minor] = entry.apiVersion.split(".").map(Number);
      return !entry.isRevoked && major === 1 && (minor ?? 0) >= 14;
    })?.api;
    if (api === this.api) return;
    this.stop();
    this.api = api;
    if (!api) return;
    const remove: (() => void)[] = [];
    try {
      for (const extension of ["html", "htm"]) remove.push(api.registerMetadataParser(extension, ({ content }) => {
        const { properties, invalid } = readHtmlProperties(content);
        // No positions or link references are exposed to the native Markdown writer.
        return !invalid && Object.keys(properties).length ? { frontmatter: properties } : null;
      }));
      this.unregister = () => this.release(remove);
    } catch (error) {
      this.release(remove);
      console.warn("HTMLeditor+: could not register Bases properties", error);
    }
  }

  private stop(): void {
    this.unregister?.();
    this.unregister = undefined;
    this.api = undefined;
  }

  private release(remove: (() => void)[]): void {
    for (const unregister of remove) {
      try { unregister(); }
      catch (error) { console.warn("HTMLeditor+: could not unregister Bases properties", error); }
    }
  }
}
