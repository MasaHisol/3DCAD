// Pure (DOM-free) helpers of the UI kit — unit-tested in tests/kit.test.ts.

export interface ColumnDef<T> {
  key: string;
  label: string;
  /** Cell value (used for display unless `render` is given, for sorting and CSV). */
  value: (row: T) => string | number;
  render?: (row: T) => Node | string;
  sortable?: boolean;
  align?: "left" | "right" | "center";
  width?: number;
}

export type SortDir = "asc" | "desc";

/** Stable sort by one column; numbers compare numerically, strings with ja collation. */
export function sortRows<T>(rows: readonly T[], col: ColumnDef<T> | undefined, dir: SortDir): T[] {
  if (!col) return [...rows];
  const sgn = dir === "asc" ? 1 : -1;
  return rows
    .map((r, i) => ({ r, i, v: col.value(r) }))
    .sort((a, b) => {
      const c = typeof a.v === "number" && typeof b.v === "number" ? a.v - b.v : String(a.v).localeCompare(String(b.v), "ja", { numeric: true });
      return c !== 0 ? c * sgn : a.i - b.i;
    })
    .map((x) => x.r);
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/** CSV with a UTF-8 BOM (so Excel reads Japanese text). */
export function toCsv<T>(rows: readonly T[], cols: readonly ColumnDef<T>[]): string {
  const lines = [cols.map((c) => csvCell(c.label)).join(","), ...rows.map((r) => cols.map((c) => csvCell(c.value(r))).join(","))];
  return "\ufeff" + lines.join("\r\n") + "\r\n";
}

/** Rows to render for a virtualised list: [start, end) plus spacer heights. */
export function virtualWindow(total: number, rowH: number, scrollTop: number, viewH: number, overscan = 8): { start: number; end: number; padTop: number; padBottom: number } {
  const start = Math.max(0, Math.floor(scrollTop / rowH) - overscan);
  const end = Math.min(total, Math.ceil((scrollTop + viewH) / rowH) + overscan);
  return { start, end: Math.max(start, end), padTop: start * rowH, padBottom: Math.max(0, total - Math.max(start, end)) * rowH };
}

/** Range selection between the anchor and the clicked key (shift-click). */
export function rangeSelect(keys: readonly string[], anchor: string | null, key: string): string[] {
  const a = anchor ? keys.indexOf(anchor) : -1, b = keys.indexOf(key);
  if (a < 0 || b < 0) return [key];
  return keys.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Keep a floating panel's remembered position inside its host. */
export function clampPos(p: { left: number; top: number }, size: { w: number; h: number }, host: { w: number; h: number }): { left: number; top: number } {
  return { left: Math.round(Math.min(Math.max(0, p.left), Math.max(0, host.w - Math.min(size.w, host.w)))), top: Math.round(Math.min(Math.max(0, p.top), Math.max(0, host.h - 32))) };
}

export interface NumberRule {
  min?: number;
  max?: number;
  integer?: boolean;
}
/** Parse a number field ("12.5", "1,5" → 1.5, optional unit suffix); null + message when invalid. */
export function parseNumber(text: string, rule: NumberRule = {}, unit = ""): { value: number | null; error: string | null } {
  let s = text.trim().replace(/,/g, ".");
  if (unit && s.endsWith(unit)) s = s.slice(0, -unit.length).trim();
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return { value: null, error: "数値を入力してください" };
  const v = Number(s);
  if (rule.integer && !Number.isInteger(v)) return { value: null, error: "整数を入力してください" };
  if (rule.min !== undefined && v < rule.min) return { value: null, error: `${rule.min} 以上にしてください` };
  if (rule.max !== undefined && v > rule.max) return { value: null, error: `${rule.max} 以下にしてください` };
  return { value: v, error: null };
}

/** WCAG relative-luminance contrast ratio of two #rrggbb colours. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.replace("#", ""), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
