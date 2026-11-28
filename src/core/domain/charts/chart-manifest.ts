import type {
  ChartOverrideManifest,
  ChartPatch
} from "./chart-types";

export const CHART_MANIFEST_ATTRIBUTE = "data-hs-chart-manifest";

function parseManifest(value: string | null | undefined): ChartOverrideManifest {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as ChartOverrideManifest;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function readChartManifest(document: Document): ChartOverrideManifest {
  const stored = document.querySelector(`meta[${CHART_MANIFEST_ATTRIBUTE}]`)?.getAttribute("content");
  const legacy = document.querySelector(`script[${CHART_MANIFEST_ATTRIBUTE}]`)?.textContent;
  return parseManifest(stored ?? legacy);
}

export function writeChartManifest(
  document: Document,
  chartKey: string,
  patch: ChartPatch
): void {
  const manifest = readChartManifest(document);
  manifest[chartKey] = patch;
  document.querySelector(`script[${CHART_MANIFEST_ATTRIBUTE}]`)?.remove();
  let element = document.querySelector(`meta[${CHART_MANIFEST_ATTRIBUTE}]`);
  if (!element) {
    element = document.createElement("meta");
    element.setAttribute(CHART_MANIFEST_ATTRIBUTE, "");
    (document.head ?? document.documentElement).append(element);
  }
  element.setAttribute("content", JSON.stringify(manifest));
}
