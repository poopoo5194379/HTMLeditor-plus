export interface GridCell {
  id: string;
  text: string;
  label: string;
  header?: boolean;
  readOnly?: boolean;
  colSpan?: number;
  rowSpan?: number;
}

export type GridRows = GridCell[][];
