import { htmlToMarkdown, Notice, setIcon } from "obsidian";
import { parseFragment, serialize, type DefaultTreeAdapterTypes as Html } from "parse5";
import type { Message, Translate } from "./i18n";

const formats = new Set(["p", "br", "b", "strong", "em", "i", "s", "del", "code", "pre", "blockquote",
  "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "a", "div", "span", "section", "article",
  "main", "header", "footer", "aside", "figure", "figcaption", "table", "thead", "tbody", "tr", "th", "td"]);

// Only pass text and simple formatting from the untrusted frame to Obsidian.
function markdownForSelection(html: string): string {
  const fragment = parseFragment(html);
  function clean(parent: Html.ParentNode): void {
    parent.childNodes = parent.childNodes.filter(node => {
      if (node.nodeName === "#text") return true;
      if (!("tagName" in node) || !formats.has(node.tagName) || node.attrs.some(attr => attr.name === "hidden")) return false;
      node.attrs = node.tagName === "a"
        ? node.attrs.filter(attr => attr.name === "href" && /^https?:\/\//i.test(attr.value))
        : [];
      clean(node);
      return true;
    });
  }
  clean(fragment);
  return htmlToMarkdown(serialize(fragment)).trim();
}

type Selection = { text: string; html: string; anchor: string };

export class ReaderTools {
  private readonly findBar: HTMLElement;
  private readonly input: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly copyBar: HTMLElement;
  private readonly previous: HTMLButtonElement;
  private readonly next: HTMLButtonElement;
  private readonly buttons: Array<[HTMLButtonElement, Message]> = [];
  private port: MessagePort | null = null;
  private selection?: Selection;
  private timer?: number;
  private composing = false;
  private matches = 0;
  private current = 0;

  constructor(private readonly stage: HTMLElement, private readonly t: Translate,
    private readonly source: (anchor: string) => string) {
    this.findBar = stage.createDiv({ cls: "ss-html-find", attr: { role: "search" } });
    this.findBar.hidden = true;
    this.input = this.findBar.createEl("input", { type: "search", attr: { maxlength: "512" } });
    this.count = this.findBar.createSpan({ attr: { role: "status" } });
    this.previous = this.button(this.findBar, "上一个匹配", () => this.search(-1), "chevron-up");
    this.next = this.button(this.findBar, "下一个匹配", () => this.search(1), "chevron-down");
    this.button(this.findBar, "关闭查找", () => this.close(), "x");
    this.copyBar = stage.createDiv({ cls: "ss-html-selection" });
    this.copyBar.hidden = true;
    this.button(this.copyBar, "复制为 Markdown", () => this.copy(true));
    this.button(this.copyBar, "复制纯文本", () => this.copy(false));
    this.input.addEventListener("compositionstart", () => { this.composing = true; });
    this.input.addEventListener("compositionend", () => { this.composing = false; this.queueSearch(); });
    this.input.addEventListener("input", () => { if (!this.composing) this.queueSearch(); });
    this.findBar.addEventListener("keydown", event => {
      if (this.composing || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") this.close();
      else if (event.key === "Enter" && event.target === this.input) this.search(event.shiftKey ? -1 : 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    this.refreshLanguage();
  }

  private button(parent: HTMLElement, label: Message, action: () => void, icon?: string): HTMLButtonElement {
    const button = parent.createEl("button", { cls: "ss-html-chrome-button", attr: { type: "button" } });
    if (icon) setIcon(button, icon);
    else button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", action);
    this.buttons.push([button, label]);
    return button;
  }

  refreshLanguage(): void {
    for (const [button, label] of this.buttons) {
      button.title = this.t(label);
      button.setAttribute("aria-label", button.title);
      if (button.parentElement === this.copyBar) button.setText(button.title);
    }
    this.input.placeholder = this.t("在当前 HTML 中查找");
    this.input.setAttribute("aria-label", this.input.placeholder);
    this.updateCount();
  }

  connect(port: MessagePort | null): void {
    this.port = port;
    this.selection = undefined;
    this.copyBar.hidden = true;
    this.composing = false;
    if (port) port.postMessage({ type: "reader" });
    else {
      this.close(false);
      this.input.value = "";
    }
  }

  open(): void {
    if (!this.port) return;
    this.findBar.hidden = false;
    this.input.focus();
    this.input.select();
  }

  private close(focus = true): void {
    window.clearTimeout(this.timer);
    this.findBar.hidden = true;
    this.port?.postMessage({ type: "search", query: "", step: 0 });
    this.matches = this.current = 0;
    this.updateCount();
    if (focus) this.stage.querySelector("iframe")?.focus({ preventScroll: true });
  }

  private queueSearch(): void {
    window.clearTimeout(this.timer);
    this.matches = this.current = 0;
    this.count.empty();
    this.previous.disabled = this.next.disabled = true;
    this.timer = window.setTimeout(() => this.search(0), 120);
  }

  private search(step: number): void {
    window.clearTimeout(this.timer);
    this.port?.postMessage({ type: "search", query: this.input.value.trim(), step });
  }

  private updateCount(): void {
    this.count.setText(this.matches ? this.current + " / " + this.matches
      : this.input.value.trim() ? this.t("无匹配") : "");
    this.previous.disabled = this.next.disabled = !this.matches;
  }

  receive(data: unknown): void {
    if (!this.port || !data || typeof data !== "object" || !("type" in data)) return;
    if (data.type === "find") this.open();
    if (data.type === "matches" && "current" in data && "total" in data &&
        typeof data.current === "number" && typeof data.total === "number" &&
        Number.isSafeInteger(data.total) && Number.isSafeInteger(data.current) &&
        data.current >= 0 && data.current <= data.total && !this.findBar.hidden) {
      this.current = data.current;
      this.matches = data.total;
      this.updateCount();
    }
    if (data.type === "selection") {
      this.selection = "text" in data && typeof data.text === "string" && data.text.trim() &&
        "html" in data && typeof data.html === "string" && "anchor" in data && typeof data.anchor === "string"
        ? { text: data.text, html: data.html, anchor: data.anchor } : undefined;
      this.copyBar.hidden = !this.selection;
    }
  }

  private async copy(markdown: boolean): Promise<void> {
    const selection = this.selection;
    if (!selection) return;
    try {
      const text = markdown
        ? (markdownForSelection(selection.html) || selection.text) + "\n\n" + this.source(selection.anchor)
        : selection.text;
      await this.stage.ownerDocument.defaultView!.navigator.clipboard.writeText(text);
      new Notice(this.t("已复制选区"));
    } catch {
      new Notice(this.t("无法复制选区，请检查剪贴板权限。"));
    }
  }
}
