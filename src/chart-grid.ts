import { chinese, type Translate } from "./i18n";
import type { ChartData } from "./core/domain/charts/chart-types";
import type { GridRows } from "./data-grid";

type Scalar = string | number | null;

function isScalar(value: unknown): value is Scalar {
  return value === null || typeof value === "number" || typeof value === "string";
}

function getValue(point: unknown): Scalar | undefined {
  if (isScalar(point)) return point;
  if (point && typeof point === "object" && "value" in point && isScalar(point.value)) return point.value;
}

export function chartGrid(data: ChartData, t: Translate = chinese): GridRows {
  const headings = data.series.map((series, index) => series.name ?? t("系列 {0}", index + 1));
  const labels = data.labels;
  const rowCount = Math.max(labels?.length ?? 0, ...data.series.map((series) => series.data.length), 0);
  const rows: GridRows = [[
    { id: "category", text: t("分类"), label: t("分类"), header: true, readOnly: true },
    ...headings.map((name, index) => ({ id: "series-" + index, text: name, label: name, header: true, readOnly: true }))
  ]];
  for (let row = 0; row < rowCount; row++) {
    rows.push([
      {
        id: row + ":label", text: String(labels?.[row] ?? row + 1),
        label: t("第 {0} 行分类", row + 1), readOnly: labels?.[row] === undefined
      },
      ...data.series.map((series, index) => {
        const value = getValue(series.data[row]);
        return {
          id: row + ":" + index, text: value === undefined && row < series.data.length ? t("复合数据") : String(value ?? ""),
          label: t("第 {0} 行，{1}", row + 1, headings[index] ?? ""),
          readOnly: value === undefined
        };
      })
    ]);
  }
  return rows;
}

export function patchChartGrid(data: ChartData, changes: ReadonlyMap<string, string>, t: Translate = chinese): ChartData {
  const result = structuredClone(data);
  for (const [id, text] of changes) {
    const [rowId, columnId] = id.split(":");
    const row = Number(rowId);
    if (columnId === "label" && result.labels) {
      result.labels[row] = text;
      continue;
    }
    const series = result.series[Number(columnId)];
    if (!series) continue;
    const point = series.data[row];
    const old = getValue(point);
    if (old === undefined) continue;
    let value: Scalar = text;
    if (typeof old === "number" || old === null) {
      value = text.trim() === "" ? (old === null ? null : "") : Number(text);
      if (value === "" || (typeof value === "number" && !Number.isFinite(value))) {
        throw new Error(t("第 {0} 行的数值需要填入数字", row + 1));
      }
    }
    series.data[row] = point && typeof point === "object" ? { ...point, value } : value;
  }
  return result;
}
