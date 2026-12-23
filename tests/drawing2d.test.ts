// 段階 4 「DWG・PDF 図面の表示」「図面の比較」: viewer maths, DXF page, raster + annotation diff.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calibrate, dxfPage, fitView, parseScale, realPerUnit, snapPoint, toPage, toScreen, zoomAt } from "../src/drawing/viewer2d/model";
import { diffAnnotations, diffRaster } from "../src/drawing/compare2d/diff";
import type { DimAnno, DrawingDoc, Sheet } from "../src/drawing/types";

const fixture = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url));

describe("2D viewer maths", () => {
  it("fits, zooms about a point and round-trips coordinates", () => {
    const v = fitView({ width: 100, height: 50 }, 1000, 600, 0);
    expect(v.zoom).toBeCloseTo(10);
    expect(toScreen(v, [50, 25])).toEqual([500, 300]);
    const z = zoomAt(v, [700, 100], 2);
    expect(toPage(z, [700, 100])).toEqual(toPage(v, [700, 100]).map((x) => expect.closeTo(x, 9)));
    expect(z.zoom).toBeCloseTo(20);
  });

  it("measures with the paper unit, drawing scale and calibration", () => {
    const pt = 25.4 / 72;
    // 100 mm drawn on paper at 1:2 → 200 mm real
    const d = (100 / pt) * realPerUnit(pt, parseScale("1:2")!);
    expect(d).toBeCloseTo(200);
    expect(parseScale("2:1")).toBeCloseTo(0.5);
    expect(parseScale("abc")).toBeNull();
    // calibrate a 100 pt segment as 50 mm
    const s = calibrate([0, 0], [100, 0], 50, pt);
    expect(100 * realPerUnit(pt, s)).toBeCloseTo(50);
    expect(() => calibrate([0, 0], [0, 0], 5, 1)).toThrow();
  });

  it("snaps to the nearest point within the screen tolerance", () => {
    const v = { zoom: 2, pan: [0, 0] as [number, number] };
    expect(snapPoint(v, [[10, 10]], [11, 11])).toEqual([10, 10]);
    expect(snapPoint(v, [[10, 10]], [20, 20])).toEqual([20, 20]);
  });

  it("reads a DXF drawing into a vector page (y down, units, text, snaps)", () => {
    const r = dxfPage(new TextDecoder().decode(fixture("drawing.dxf")));
    expect(r.mmPerUnit).toBe(1);
    expect(r.page.paths!.length).toBe(6); // 4 lines, circle, arc
    expect(r.page.texts!.map((t) => t.text)).toEqual(["PLATE 100x50"]);
    // the rectangle's width is preserved, y is flipped (top edge above the bottom edge on screen)
    const lines = r.page.paths!.filter((p) => p.length === 2);
    const xs = lines.flat().map((p) => p[0]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(100);
    const top = lines.find((p) => p[0][1] === p[1][1] && p[0][0] !== p[1][0] && Math.min(p[0][1], p[1][1]) < r.page.height / 2)!;
    expect(top).toBeTruthy();
    expect(r.page.snaps!.length).toBeGreaterThan(8);
  });
});

/** Two RGBA images with a rectangle outline; B's rectangle is wider. */
function rectImage(w: number, h: number, rw: number): Uint8ClampedArray {
  const d = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x: number, y: number) => {
    const o = (y * w + x) * 4;
    d[o] = d[o + 1] = d[o + 2] = 0;
  };
  for (let x = 10; x <= 10 + rw; x++) (set(x, 10), set(x, 40));
  for (let y = 10; y <= 40; y++) (set(10, y), set(10 + rw, y));
  return d;
}

describe("drawing compare", () => {
  it("detects added and removed geometry", () => {
    const a = rectImage(160, 60, 100), b = rectImage(160, 60, 130);
    const same = diffRaster(a, a, 160, 60);
    expect(same.added + same.removed).toBe(0);
    expect(same.regions).toEqual([]);
    const r = diffRaster(a, b, 160, 60, { tolPx: 1, cell: 8 });
    expect(r.removed).toBeGreaterThan(20); // A's right edge at x=110
    expect(r.added).toBeGreaterThan(20); // B's right edge at x=140 + longer top / bottom
    expect(r.regions.length).toBeGreaterThan(0);
    // removed pixel is red, unchanged ink grey
    const at = (x: number, y: number) => [...r.rgba.slice((y * 160 + x) * 4, (y * 160 + x) * 4 + 3)];
    expect(at(110, 25)).toEqual([220, 38, 38]);
    expect(at(140, 25)).toEqual([22, 163, 74]);
    expect(at(10, 25)).toEqual([170, 170, 170]);
  });

  it("tolerates a 1 px shift", () => {
    const a = rectImage(160, 60, 100);
    const b = new Uint8ClampedArray(a.length).fill(255);
    for (let y = 0; y < 60; y++) for (let x = 1; x < 160; x++) for (let c = 0; c < 4; c++) b[(y * 160 + x) * 4 + c] = a[(y * 160 + x - 1) * 4 + c];
    const r = diffRaster(a, b, 160, 60, { tolPx: 2 });
    expect(r.added + r.removed).toBe(0);
  });

  it("lists changed dimension values by annotation id", () => {
    const dim = (id: string, len: number, extra: Partial<DimAnno> = {}): DimAnno => ({ id, type: "dim", view: "v1", kind: "horizontal", refs: [{ kind: "point", p: [0, 0] }, { kind: "point", p: [len, 0] }], pos: [len / 2, -10], ...extra });
    const sheet = (annos: Sheet["annos"]): Sheet => ({ id: "s1", name: "シート1", size: "A3", landscape: true, views: [], annos });
    const doc = (annos: Sheet["annos"]): DrawingDoc => ({ sheets: [sheet(annos)], title: {} as DrawingDoc["title"], nextLetter: 0 });
    const a = doc([dim("d1", 40), dim("d2", 20), dim("d3", 10), { id: "n1", type: "note", x: 5, y: 5, text: "注記" }]);
    const b = doc([dim("d1", 45, { pos: [0, -20] }), dim("d2", 20, { pos: [99, 99] }), dim("d4", 8), { id: "n1", type: "note", x: 50, y: 5, text: "注記" }]);
    const ch = diffAnnotations(a, b);
    const byId = new Map(ch.map((c) => [c.id, c]));
    expect(byId.get("d1")).toMatchObject({ change: "changed", label: "寸法", valueBefore: 40, valueAfter: 45, before: "40", after: "45" });
    expect(byId.has("d2")).toBe(false); // moved only
    expect(byId.has("n1")).toBe(false); // moved only
    expect(byId.get("d3")).toMatchObject({ change: "removed", valueBefore: 10 });
    expect(byId.get("d4")).toMatchObject({ change: "added", valueAfter: 8 });
    // tolerance change on the same value is a change too
    const t = diffAnnotations(a, doc([dim("d1", 40, { tol: { kind: "sym", value: "0.1" } })]));
    expect(t.find((c) => c.id === "d1")?.change).toBe("changed");
  });
});
