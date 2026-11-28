export interface OpenShadowMaterializationResult {
  hosts: number;
  styles: number;
}

/**
 * Materialize open shadow roots attached to regular HTML elements.
 *
 * Some generated, single-file presentations use Shadow DOM only as a CSS
 * isolation wrapper. That content renders in Chromium, but ordinary DOM
 * scanners (selection, layer discovery, dom-to-pptx, image loading checks)
 * cannot see through the shadow boundary. Moving the rendered nodes into the
 * host's light DOM makes those documents editable and exportable.
 *
 * Custom elements are deliberately excluded: their shadow tree is normally
 * component implementation state and flattening it could break behaviour.
 */
export function materializeOpenAuthoringShadowRoots(
  root: Document | ShadowRoot = document
): OpenShadowMaterializationResult {
  let hosts = 0;
  let styles = 0;
  let scopeCounter = 0;

  const eligibleHosts = Array.from(root.querySelectorAll<HTMLElement>("*"))
    .filter((host) => {
      const shadow = host.shadowRoot;
      if (!shadow || host.localName.includes("-")) return false;
      const meaningfulLightDom = Array.from(host.childNodes).some((node) =>
        node.nodeType === 1 || Boolean(node.textContent?.trim())
      );
      return !meaningfulLightDom && shadow.childNodes.length > 0;
    });
  if (eligibleHosts.length === 0) return { hosts, styles };

  // Shadow DOM also prevents document-level selectors from leaking inward.
  // Preserve that half of the isolation before moving the nodes. Without the
  // lower scope boundary, a deck shell's `.slide { display:none }` can hide a
  // nested page that independently uses the same class name.
  if (root.nodeType === 9) {
    for (const style of root.querySelectorAll<HTMLStyleElement>(
      "style:not([data-hs-shadow-outer-scope])"
    )) {
      if (style.closest("[data-hs-shadow-scope]")) continue;
      const css = style.textContent ?? "";
      style.textContent = `@scope (:root) to ([data-hs-shadow-scope] > *) {\n${css}\n}`;
      style.setAttribute("data-hs-shadow-outer-scope", "");
    }
  }

  const visit = (searchRoot: Document | ShadowRoot): void => {
    const elements = Array.from(searchRoot.querySelectorAll<HTMLElement>("*"));
    for (const host of elements) {
      const shadow = host.shadowRoot;
      if (!shadow || host.localName.includes("-")) continue;

      // Preserve authored fallback/light-DOM content. The corner case this
      // helper targets uses an otherwise empty regular element as the host.
      const meaningfulLightDom = Array.from(host.childNodes).some((node) =>
        node.nodeType === 1 || Boolean(node.textContent?.trim())
      );
      if (meaningfulLightDom || shadow.childNodes.length === 0) {
        visit(shadow);
        continue;
      }

      // Flatten nested eligible roots before moving this tree into light DOM.
      visit(shadow);

      const scope = `hs-shadow-${scopeCounter++}`;
      host.setAttribute("data-hs-shadow-scope", scope);
      for (const style of shadow.querySelectorAll<HTMLStyleElement>("style")) {
        const css = style.textContent ?? "";
        style.textContent = `@scope ([data-hs-shadow-scope="${scope}"]) {\n${css.replace(/:root\b/g, ":scope")}\n}`;
        styles += 1;
      }

      const nodes = Array.from(shadow.childNodes);
      // An attached shadow root cannot be detached. Keep a slot in the now
      // empty tree so the materialized light-DOM nodes are actually painted.
      const slot = host.ownerDocument.createElement("slot");
      shadow.replaceChildren(slot);
      host.replaceChildren(...nodes);
      host.setAttribute("data-hs-materialized-shadow-root", "");
      hosts += 1;
    }
  };

  visit(root);
  return { hosts, styles };
}
