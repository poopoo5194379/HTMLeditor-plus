import { DynamicNodeManager, DYNAMIC_PATCH_ATTRIBUTE } from "./core/editor-runtime/dynamic-nodes";
import { replayTextOverride, TEXT_OVERRIDE_ATTRIBUTE } from "./text-overrides";

function start(): void {
  if (document.querySelector(`[${TEXT_OVERRIDE_ATTRIBUTE}]`)) {
    const replay = (node: Element): void => replayTextOverride(node, document);
    const selector = `[${TEXT_OVERRIDE_ATTRIBUTE}]`;
    for (const node of document.querySelectorAll(selector)) replay(node);
    const observer = new MutationObserver((changes) => {
      const targets = new Set<Element>();
      for (const change of changes) {
        const element = change.target instanceof Element ? change.target : change.target.parentElement;
        if (element?.matches(selector)) targets.add(element);
        for (const added of change.addedNodes) {
          if (!(added instanceof Element)) continue;
          if (added.matches(selector)) targets.add(added);
          for (const marked of added.querySelectorAll(selector)) targets.add(marked);
        }
      }
      for (const target of targets) if (target.isConnected) replay(target);
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
  }
  // The normal editing runtime already handles dynamic patches there.
  const reading = document.querySelector("meta[data-hs-reading-overrides]");
  if (reading && document.querySelector(`[${DYNAMIC_PATCH_ATTRIBUTE}]`)) {
    new DynamicNodeManager().start(true);
  }
}

// Start after author DOMContentLoaded handlers. Observe later author renders.
document.addEventListener("DOMContentLoaded", () => queueMicrotask(start), { once: true });
