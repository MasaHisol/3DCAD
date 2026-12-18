import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { clampPos, contrastRatio, parseNumber, rangeSelect, sortRows, toCsv, virtualWindow, type ColumnDef } from "../src/ui/kit/logic";

type R = { n: string; q: number };
const cols: ColumnDef<R>[] = [
  { key: "n", label: "名前", value: (r) => r.n },
  { key: "q", label: "数量", value: (r) => r.q },
];
const rows: R[] = [{ n: "b10", q: 2 }, { n: "a, \"x\"", q: 10 }, { n: "b9", q: 2 }];

describe("UI kit logic", () => {
  it("sorts numerically / naturally and stably", () => {
    expect(sortRows(rows, cols[1], "asc").map((r) => r.n)).toEqual(["b10", "b9", 'a, "x"']);
    expect(sortRows(rows, cols[1], "desc").map((r) => r.q)).toEqual([10, 2, 2]);
    expect(sortRows(rows, cols[0], "asc").map((r) => r.n)).toEqual(['a, "x"', "b9", "b10"]);
  });
  it("exports CSV with BOM and quoting", () => {
    const csv = toCsv(rows, cols);
    expect(csv.startsWith("\ufeff名前,数量\r\n")).toBe(true);
    expect(csv).toContain('"a, ""x""",10');
  });
  it("virtualises a window of rows", () => {
    const w = virtualWindow(10000, 20, 2000, 400, 5);
    expect(w.start).toBe(95);
    expect(w.end).toBe(125);
    expect(w.padTop + (w.end - w.start) * 20 + w.padBottom).toBe(200000);
    expect(virtualWindow(3, 20, 0, 400)).toEqual({ start: 0, end: 3, padTop: 0, padBottom: 0 });
  });
  it("range-selects between anchor and key", () => {
    expect(rangeSelect(["a", "b", "c", "d"], "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeSelect(["a", "b"], null, "b")).toEqual(["b"]);
  });
  it("clamps remembered panel positions into the host", () => {
    expect(clampPos({ left: 5000, top: -20 }, { w: 300, h: 200 }, { w: 1000, h: 600 })).toEqual({ left: 700, top: 0 });
  });
  it("parses and validates numbers with units", () => {
    expect(parseNumber("12.5 mm", {}, "mm")).toEqual({ value: 12.5, error: null });
    expect(parseNumber("1,5").value).toBe(1.5);
    expect(parseNumber("abc").error).toBeTruthy();
    expect(parseNumber("3.5", { integer: true }).error).toBeTruthy();
    expect(parseNumber("-1", { min: 0 }).error).toContain("0 以上");
  });
  it("design tokens meet WCAG AA contrast in both themes", () => {
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8") + readFileSync(new URL("../src/ui/kit/tokens.css", import.meta.url), "utf8");
    const theme = (sel: string) => {
      const out: Record<string, string> = {};
      const re = new RegExp(`(^|\\n)${sel.replace(/[[\]()"=]/g, "\\$&")} \\{([^}]*)\\}`, "g");
      for (const m of css.matchAll(re)) for (const d of m[2].matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)) out[d[1]] = d[2];
      return out;
    };
    const light = theme(":root");
    const dark = { ...light, ...theme(':root[data-theme="dark"]') };
    for (const t of [light, dark]) {
      for (const bg of ["surface", "surface-2", "surface-3"]) for (const fg of ["text", "text-2", "text-3"]) expect(contrastRatio(t[fg], t[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t["accent-text"], t.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
