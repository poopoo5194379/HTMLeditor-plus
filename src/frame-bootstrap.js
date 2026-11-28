(() => {
  const channel = new MessageChannel();
  const sendToEditorHost = channel.port1.postMessage.bind(channel.port1);
  window.parent.postMessage({ source: "sierrastudio-editor-port" }, "*", [channel.port2]);

  window.addEventListener("keydown", (event) => {
    if (!event.isTrusted || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    // Blurring first lets the core runtime commit an active contenteditable.
    document.activeElement?.blur();
    sendToEditorHost({ source: "html-studio-agent", type: "save-request" });
  }, true);

  channel.port1.onmessage = (event) => {
    if (event.data !== "flush") return;
    document.activeElement?.blur();
    sendToEditorHost({ source: "html-studio-agent", type: "flushed" });
  };

  document.addEventListener("DOMContentLoaded", () => {
    /* EDITOR_ENTRY */
  }, { once: true });
})();
