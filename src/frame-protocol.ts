import { describeInspectorSelection } from "./inspector-selection";
import type { EditorToHostMessage, EditorToHostPayload } from "./core/editor-runtime/protocol";

export type * from "./core/editor-runtime/protocol";
export { isHostMessage } from "./core/editor-runtime/protocol";

declare const sendToEditorHost: (message: EditorToHostMessage) => void;

export function postToHost(message: EditorToHostPayload): void {
  if (message.type === "selection") {
    sendToEditorHost({ source: "html-studio-agent", ...message, selection: describeInspectorSelection(message.selection) });
    return;
  }
  // The editor also emits a legacy chart command containing the full config.
  // Store it on its chart element so the same component initializes on reopen.
  if (message.type === "command" && message.payload.type === "chart.patch") {
    const { chartKey, before, after } = message.payload;
    if (chartKey.startsWith("hs-chart:") && "xAxis" in after && "series" in after) {
      sendToEditorHost({
        source: "html-studio-agent",
        type: "command",
        payload: {
          type: "attribute.set",
          nodeId: chartKey.slice("hs-chart:".length),
          name: "data-hs-chart-data",
          before: JSON.stringify(before),
          after: JSON.stringify(after)
        }
      });
      return;
    }
  }
  sendToEditorHost({ source: "html-studio-agent", ...message });
}
