import { parse, serializeOuter } from "parse5";
import { parseHTML } from "linkedom";
import { applyCommandToHtml } from "./core/domain/document/html-document";
import { injectChartOverrideBootstrap } from "./chart-override-bootstrap";
import { beforeTextForRichEdit, rememberTextOverride } from "./text-overrides";
import { newNodeId } from "./core/shared/ids";
import { addHeadingAnchors } from "./html-knowledge";
import type { CommandPayload } from "./core/domain/commands/schema";

function prepareDocument(source: string): string {
  source = addHeadingAnchors(source);
  // Normalize fragments and documents with omitted head/body, without running scripts.
  // Use parse5 only when the existing document does not already have explicit structure.
  const original = parseHTML(source).document;
  let document = original;
  if (original.documentElement?.localName !== "html"
      || !original.querySelector("html > head") || !original.querySelector("html > body")) {
    const normalized = parse(source);
    const html = normalized.childNodes.find((node) => node.nodeName === "html");
    if (!html) throw new Error("Invalid HTML document");
    document = parseHTML("<!doctype html>" + serializeOuter(html)).document;
  }
  const used = new Set<string>();
  for (const node of document.body.querySelectorAll("*")) {
    // Preserve stable anchors for chart overrides written by SierraStudio.
    let id = node.getAttribute("data-hs-id") ?? node.getAttribute("data-hs-chart-stable-id");
    if (!id?.startsWith("node_") || used.has(id)) id = newNodeId();
    node.setAttribute("data-hs-id", id);
    used.add(id);
  }
  return "<!doctype html>\n" + document.documentElement.outerHTML;
}

export class DocumentSession {
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private savedWorking: string;

  constructor(public source: string, public working = prepareDocument(source)) {
    this.savedWorking = working;
  }

  get dirty(): boolean {
    return this.working !== this.savedWorking;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  apply(command: CommandPayload): void {
    let next = applyCommandToHtml(this.working, command);
    if ((command.type === "text.set" || command.type === "text.patchStyle") && next !== this.working) {
      const updated = parseHTML(next).document;
      // Static-only documents need no replay metadata.
      const canRepaint = updated.querySelector("script:not([type]),script[type=module],script[type*=javascript]")
        || [...updated.querySelectorAll("*")].some((element) =>
          [...element.attributes].some(({ name }) => name.startsWith("on"))
        );
      if (canRepaint) {
        const node = [...updated.querySelectorAll("[data-hs-id]")].find((candidate) =>
          candidate.getAttribute("data-hs-id") === command.nodeId
        );
        if (node) {
          const before = command.type === "text.set" ? command.before : beforeTextForRichEdit(node, command.before);
          if (before !== undefined) rememberTextOverride(node, before, node.textContent ?? "");
          next = "<!doctype html>\n" + updated.documentElement.outerHTML;
        }
      }
    }
    if (next === this.working) return;
    this.undoStack.push(this.working);
    // History is kept in memory for the current tab.
    if (this.undoStack.length > 40) this.undoStack.shift();
    this.redoStack = [];
    this.working = next;
  }

  undo(): void {
    const previous = this.undoStack.pop();
    if (previous === undefined) return;
    this.redoStack.push(this.working);
    this.working = previous;
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(this.working);
    this.working = next;
  }

  snapshot(): { expected: string; working: string; html: string } {
    const working = this.working;
    const document = parseHTML(working).document;
    for (const script of document.querySelectorAll("script[data-hs-chart-runtime]")) script.remove();
    const html = injectChartOverrideBootstrap("<!doctype html>\n" + document.documentElement.outerHTML);
    return { expected: this.source, working, html };
  }

  markSaved(source: string, working: string): void {
    this.source = source;
    this.savedWorking = working;
  }
}
