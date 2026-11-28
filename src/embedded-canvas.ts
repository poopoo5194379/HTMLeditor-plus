export const EMBEDDED_CANVAS_REQUEST = "html-editor-plus-embedded-canvas-source";

const bootstrap = `<!doctype html><meta charset="utf-8"><script>
(() => {
  // Keep the data: document's opaque origin when replacing the bootstrap.
  if (location.protocol !== "data:" || window.origin !== "null") return;
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = (event) => {
    if (typeof event.data !== "string") return;
    port1.close();
    const documentSource = new Blob([event.data], { type: "text/html;charset=utf-8" });
    location.replace(URL.createObjectURL(documentSource));
  };
  parent.postMessage({ source: "${EMBEDDED_CANVAS_REQUEST}" }, "*", [port2]);
})();
</script>`;

export const EMBEDDED_CANVAS_URL = "data:text/html;charset=utf-8," + encodeURIComponent(bootstrap);
