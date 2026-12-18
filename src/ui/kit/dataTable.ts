// DataTable: columns, click-to-sort, row selection with sync callbacks
// (click / Ctrl / Shift / keyboard), virtualised rendering for large lists, CSV.
import { download, h } from "../dom";
import { rangeSelect, sortRows, toCsv, virtualWindow, type ColumnDef, type SortDir } from "./logic";

export interface DataTableOptions<T> {
  label: string;
  columns: ColumnDef<T>[];
  rowKey: (row: T) => string;
  onSelect?: (keys: string[]) => void;
  onActivate?: (row: T) => void;
  /** Rows above this count are virtualised (fixed row height). */
  virtualAbove?: number;
  rowHeight?: number;
  rowClass?: (row: T) => string;
  /** Extra attributes per row (e.g. data-* hooks used by e2e scripts). */
  rowAttrs?: (row: T) => Record<string, string>;
}

export class DataTable<T> {
  readonly el: HTMLElement;
  private body = h("tbody");
  private head = h("tr");
  private rows: T[] = [];
  private view: T[] = [];
  private sortKey: string | null = null;
  private dir: SortDir = "asc";
  private sel = new Set<string>();
  private anchor: string | null = null;

  constructor(private o: DataTableOptions<T>) {
    for (const c of o.columns) {
      const th = h("th", { scope: "col", "data-col": c.key, style: c.width ? `width:${c.width}px` : undefined }, c.label);
      if (c.sortable !== false) {
        th.setAttribute("aria-sort", "none");
        th.tabIndex = 0;
        const go = () => this.sortBy(c.key);
        th.addEventListener("click", go);
        th.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go()));
      }
      this.head.appendChild(th);
    }
    const table = h("table", { class: "kit-table", role: "grid", "aria-label": o.label, "aria-multiselectable": "true" }, h("thead", {}, this.head), this.body);
    this.el = h("div", { class: "kit-table-wrap", tabindex: "-1" }, table);
    this.el.addEventListener("scroll", () => this.isVirtual() && this.render());
    this.body.addEventListener("keydown", (e) => this.onKey(e));
  }

  setRows(rows: T[]) {
    this.rows = rows;
    this.applySort();
  }
  sortBy(key: string, dir?: SortDir) {
    this.dir = dir ?? (this.sortKey === key && this.dir === "asc" ? "desc" : "asc");
    this.sortKey = key;
    this.head.querySelectorAll<HTMLElement>("th[aria-sort]").forEach((th) => th.setAttribute("aria-sort", th.dataset.col === key ? (this.dir === "asc" ? "ascending" : "descending") : "none"));
    this.applySort();
  }
  /** Set the selection from outside (does not call onSelect). */
  setSelection(keys: Iterable<string>) {
    this.sel = new Set(keys);
    this.body.querySelectorAll<HTMLElement>("tr[data-key]").forEach((tr) => tr.setAttribute("aria-selected", String(this.sel.has(tr.dataset.key!))));
  }
  selection(): string[] {
    return [...this.sel];
  }
  csv(): string {
    return toCsv(this.view, this.o.columns);
  }
  exportCsv(name: string) {
    download(name, this.csv(), "text/csv");
  }

  private applySort() {
    this.view = sortRows(this.rows, this.o.columns.find((c) => c.key === this.sortKey), this.dir);
    this.render();
  }
  private isVirtual() {
    return this.view.length > (this.o.virtualAbove ?? 300);
  }
  private render() {
    const rh = this.o.rowHeight ?? 24;
    const w = this.isVirtual() ? virtualWindow(this.view.length, rh, this.el.scrollTop, this.el.clientHeight || 380) : { start: 0, end: this.view.length, padTop: 0, padBottom: 0 };
    const pad = (px: number) => h("tr", { "aria-hidden": "true", style: `height:${px}px` }, h("td", { colspan: String(this.o.columns.length) }));
    const out: HTMLElement[] = [];
    if (w.padTop) out.push(pad(w.padTop));
    for (let i = w.start; i < w.end; i++) out.push(this.rowEl(this.view[i], i));
    if (w.padBottom) out.push(pad(w.padBottom));
    this.body.replaceChildren(...out);
  }
  private rowEl(r: T, i: number) {
    const key = this.o.rowKey(r);
    const tr = h("tr", { "data-key": key, "aria-rowindex": String(i + 2), "aria-selected": String(this.sel.has(key)), tabindex: "-1", class: this.o.rowClass?.(r) || undefined });
    for (const [k, v] of Object.entries(this.o.rowAttrs?.(r) ?? {})) tr.setAttribute(k, v);
    for (const c of this.o.columns) tr.appendChild(h("td", { style: c.align ? `text-align:${c.align}` : undefined }, c.render ? c.render(r) : String(c.value(r))));
    tr.addEventListener("click", (e) => this.click(key, e.ctrlKey || e.metaKey, e.shiftKey));
    tr.addEventListener("dblclick", () => this.o.onActivate?.(r));
    return tr;
  }
  private click(key: string, toggle: boolean, range: boolean) {
    if (range) this.sel = new Set(rangeSelect(this.view.map(this.o.rowKey), this.anchor, key));
    else if (toggle) this.sel.has(key) ? this.sel.delete(key) : this.sel.add(key);
    else this.sel = new Set([key]);
    if (!range) this.anchor = key;
    this.setSelection(this.sel);
    this.o.onSelect?.(this.selection());
  }
  private onKey(e: KeyboardEvent) {
    const tr = (e.target as HTMLElement).closest<HTMLElement>("tr[data-key]");
    if (!tr) return;
    const keys = this.view.map(this.o.rowKey);
    const i = keys.indexOf(tr.dataset.key!);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = Math.max(0, Math.min(keys.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)));
      this.click(keys[n], false, e.shiftKey);
      this.body.querySelector<HTMLElement>(`tr[data-key="${CSS.escape(keys[n])}"]`)?.focus();
    } else if (e.key === "Enter") this.o.onActivate?.(this.view[i]);
    else if (e.key === " ") (e.preventDefault(), this.click(keys[i], true, false));
  }
}
