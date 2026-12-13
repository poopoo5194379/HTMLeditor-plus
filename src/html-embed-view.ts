import { MarkdownRenderChild, TFile, normalizePath, type App, type Plugin } from "obsidian";
import { prepareCanvasDocument, type FileResources } from "./canvas-document";
import { HTML_EMBED_BLOCK, HtmlFragmentError, parseHtmlEmbed, type HtmlEmbed } from "./html-embed-fragment";
import { isHtmlPath } from "./html-knowledge";
import type { Message, Translate } from "./i18n";

type OpenSource = (file: TFile, fragment: string) => Promise<void>;

export function registerHtmlEmbeds(plugin: Plugin, resources: FileResources, t: Translate, openSource: OpenSource): void {
  plugin.registerMarkdownCodeBlockProcessor(HTML_EMBED_BLOCK, (source, container, ctx) => {
    const embed = parseHtmlEmbed(source);
    if (!embed) {
      container.createDiv({ cls: "ss-html-embed-message", text: t("嵌入格式有误，请使用 文件.html#锚点|600x400。") });
      return;
    }
    ctx.addChild(new HtmlEmbedView(container, plugin.app, ctx.sourcePath, embed, resources, t, openSource));
  });
}

class HtmlEmbedView extends MarkdownRenderChild {
  private stage!: HTMLElement;
  private openButton!: HTMLButtonElement;
  private file: TFile | null = null;
  private dependencies: ReadonlySet<string> = new Set();
  private timer?: number;
  private revision = 0;

  constructor(container: HTMLElement, private readonly app: App, private readonly notePath: string,
    private readonly embed: HtmlEmbed, private readonly resources: FileResources, private readonly t: Translate,
    private readonly openSource: OpenSource) { super(container); }

  onload(): void {
    this.containerEl.addClass("ss-html-embed");
    this.containerEl.setCssProps({
      "--ss-html-embed-width": this.embed.width + "px",
      "--ss-html-embed-height": this.embed.height + "px"
    });
    this.stage = this.containerEl.createDiv({ cls: "ss-html-embed-stage" });
    const footer = this.containerEl.createDiv({ cls: "ss-html-embed-footer" });
    this.openButton = footer.createEl("button", { text: this.t("打开 HTML 原文"), attr: { type: "button" } });
    this.openButton.hidden = true;
    this.openButton.addEventListener("click", () => {
      if (this.file) void this.openSource(this.file, encodeURIComponent(this.embed.id));
    });
    this.showMessage("正在载入 HTML…");

    const vault = this.app.vault;
    this.registerEvent(vault.on("modify", (file) => {
      if (file === this.file || this.dependencies.has(file.path)) this.schedule();
    }));
    this.registerEvent(vault.on("delete", (file) => {
      if (file === this.file || this.dependencies.has(file.path)) this.schedule();
    }));
    this.registerEvent(vault.on("rename", (file, oldPath) => {
      if (file === this.file || this.dependencies.has(oldPath) || this.dependencies.has(file.path) || !this.file) this.schedule();
    }));
    this.registerEvent(vault.on("create", (file) => {
      if ((!this.file && isHtmlPath(file.path)) || this.dependencies.has(file.path)) this.schedule();
    }));
    void this.render(++this.revision);
  }

  onunload(): void {
    this.revision++;
    window.clearTimeout(this.timer);
    this.containerEl.empty();
  }

  private schedule(): void {
    const revision = ++this.revision;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { void this.render(revision); }, 100);
  }

  private showMessage(key: Message): void {
    this.stage.empty();
    this.stage.createDiv({ cls: "ss-html-embed-message", text: this.t(key), attr: { role: "status" } });
  }

  private async render(revision: number): Promise<void> {
    const { vault, metadataCache } = this.app;
    const { path, id } = this.embed;
    const file = path.startsWith("/")
      ? vault.getFileByPath(normalizePath(path.slice(1)))
      : metadataCache.getFirstLinkpathDest(path, this.notePath);
    this.file = file instanceof TFile && isHtmlPath(file.path) ? file : null;
    this.openButton.hidden = !this.file;
    if (!file || !this.file) { this.dependencies = new Set(); this.showMessage("找不到嵌入引用的 HTML 文件。"); return; }
    const sourcePath = file.path;
    try {
      const prepared = await prepareCanvasDocument(await vault.cachedRead(file), sourcePath, this.resources, false, id);
      if (revision !== this.revision) return;
      this.dependencies = prepared.dependencies;
      this.stage.empty();
      const frame = this.stage.createEl("iframe", {
        attr: {
          title: this.t("HTML 嵌入 · {0}", path + "#" + id),
          sandbox: prepared.interactive ? "allow-scripts" : "",
          loading: "lazy",
          referrerpolicy: "no-referrer"
        }
      });
      frame.srcdoc = prepared.html;
    } catch (error) {
      if (revision !== this.revision) return;
      const messages = { missing: "原文中找不到这个锚点。", duplicate: "原文有重复的锚点，请选一个唯一的 ID。",
        empty: "这个片段没有可嵌入的内容，请打开原文查看。" } as const;
      this.showMessage(error instanceof HtmlFragmentError ? messages[error.reason] : "无法载入嵌入片段。");
    }
  }
}
