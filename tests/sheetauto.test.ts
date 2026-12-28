import { describe, expect, it } from "vitest";
import { allowance, bendCalc, bendMaterial, deduction, kFactorFor, standardV } from "../src/sheetmetal/bendTables";
import { defaultTooling, suggestOrder, verifyOrder, type SeqPart } from "../src/sheetmetal/bendSeq";
import { flatPattern, outerEdges, type SheetStyle } from "../src/sheetmetal/sheet";
import { flatContour, flatDxf, polyArea } from "../src/sheetmetal/flatDxf";
import { minGap, nest, polyDistance } from "../src/sheetmetal/nest";
import { nestDxf, seqPartFromFlat } from "../src/sheetmetal/seqPart";
import type { Vec2 } from "../src/core/types";

const rectLoop = (w: number, h: number) =>
  outerEdges([
    { t: "line", a: [0, 0], b: [w, 0] },
    { t: "line", a: [w, 0], b: [w, h] },
    { t: "line", a: [w, h], b: [0, h] },
    { t: "line", a: [0, h], b: [0, 0] },
  ]);

describe("bend tables", () => {
  // reference: 90° bends, BA = π/2 (R + K T), K from the R/T table, BD = 2 (R + T) − BA,
  // and the shop's measured deduction where the table has one
  const ref: [string, number, number, number, number, number, string][] = [
    // material, angle, T, R, BA, BD, source
    ["spcc", 90, 2, 2, 4.4, 3.6, "table"],
    ["spcc", 90, 1.2, 1, 2.1929, 2.2071, "formula"],
    ["spcc", 90, 3, 10, 18.0642, 7.9358, "formula"],
    ["sus304", 90, 1.5, 3, 5.702, 3.298, "formula"],
    ["spcc", 45, 2, 2, 2.0892, 1.2245, "formula"],
    ["a5052", 90, 3, 3, 6.6, 5.4, "table"],
  ];
  it("matches the reference table", () => {
    for (const [m, a, t, r, ba, bd, src] of ref) {
      const c = bendCalc(bendMaterial(m), a, t, r);
      expect(c.ba, `${m} ${a} T${t} R${r}`).toBeCloseTo(ba, 3);
      expect(c.bd, `${m} ${a} T${t} R${r}`).toBeCloseTo(bd, 3);
      expect(c.source).toBe(src);
    }
    expect(kFactorFor(bendMaterial("spcc"), 2, 1)).toBe(0.33);
    expect(kFactorFor(bendMaterial("spcc"), 2, 8)).toBe(0.5);
    expect(deduction(90, 2, 2, 0.4) + allowance(90, 2, 2, 0.4)).toBeCloseTo(8, 9);
    expect(standardV(2)).toBe(16);
  });
});

describe("bend sequence", () => {
  const tool = defaultTooling(1.6, 12);
  const part = (legs: number[], ang: number[]): SeqPart => ({ thickness: 1.6, sections: [{ legs, bends: ang.map((a, i) => ({ id: `b${i + 1}`, label: `曲げ ${i + 1}`, angle: a })) }] });
  it("detects an infeasible order and suggests a feasible one", () => {
    const p = part([20, 40, 80], [90, 90]);
    const bad = verifyOrder(p, ["b2", "b1"], tool);
    expect(bad.ok).toBe(false);
    expect(bad.steps[1].collisions.length).toBeGreaterThan(0);
    const s = suggestOrder(p, tool)!;
    expect(s).toEqual(["b1", "b2"]);
    expect(verifyOrder(p, s, tool).ok).toBe(true);
  });
  it("detects a flange too short for the die and C channels needing special tools", () => {
    const r = verifyOrder(part([4, 50], [90]), ["b1"], tool);
    expect(r.ok).toBe(false);
    expect(r.steps[0].shortFlange?.min).toBeCloseTo(8.4, 9);
    expect(suggestOrder(part([12, 40, 30, 40, 12], [90, 90, 90, 90]), tool)).toBeNull();
    // Z bend: one up, one down (turned over) — both orders work
    const z = part([30, 20, 30], [90, -90]);
    const zr = verifyOrder(z, ["b1", "b2"], tool);
    expect(zr.ok).toBe(true);
    expect(zr.steps[1].flipped).toBe(true);
  });
});

const style: SheetStyle = { thickness: 2, radius: 2, k: 0.44 };
function bracket() {
  const e = rectLoop(100, 60);
  return flatPattern({ outerPoly: [[0, 0], [100, 0], [100, 60], [0, 60]], holePolys: [[[45, 25], [55, 25], [55, 35], [45, 35]]], flanges: [{ edge: e[0], angle: 90, length: 26, down: false }, { edge: e[1], angle: 90, length: 26, down: false }] }, style);
}

describe("flat pattern export", () => {
  it("merges strips, cuts corner reliefs and writes layered DXF with notes", () => {
    const fp = bracket();
    const open = flatContour(fp, style);
    expect(open.outer.length).toBe(1);
    expect(open.inner.length).toBe(1);
    const ba = (Math.PI / 2) * (2 + 0.88);
    expect(open.area).toBeCloseTo(100 * 60 - 100 + 2 * 100 * (ba + 26) - 40 * (ba + 26) + 0, 0);
    const round = flatContour(fp, style, { corner: "round" });
    expect(round.area).toBeLessThan(open.area);
    const dxf = flatDxf(fp, style, { corner: "round" });
    for (const l of ["OUTER", "INNER", "BEND_UP", "BEND_NOTE"]) expect(dxf).toContain(`\r\n8\r\n${l}\r\n`);
    expect(dxf).toContain("UP 90%%d R2 BA4.52");
    const seq = seqPartFromFlat(fp, style);
    expect(seq.sections.length).toBe(2);
  });
});

describe("nesting", () => {
  it("places copies without overlap and reports utilisation", async () => {
    const fp = bracket();
    const ct = flatContour(fp, style);
    const outline = ct.outer[0];
    const area = Math.abs(polyArea(outline)) - ct.inner.reduce((a, p) => a + Math.abs(polyArea(p)), 0);
    const r = await nest([{ id: "p", name: "BR", outline, area, qty: 10 }], { sheet: { w: 1000, h: 500 }, spacing: 5, margin: 10, rotations: [0, 90, 180, 270] });
    expect(r.unplaced.length).toBe(0);
    expect(r.placements.length).toBe(10);
    expect(minGap(r)).toBeGreaterThanOrEqual(5 - 1e-6);
    for (const p of r.placements) for (const [x, y] of p.poly) expect(x >= 10 - 1e-6 && y >= 10 - 1e-6 && x <= 990 + 1e-6 && y <= 490 + 1e-6).toBe(true);
    expect(r.sheets).toBe(1);
    expect(r.total).toBeCloseTo((10 * area) / (1000 * 500), 9);
    expect(r.usedUtilisation[0]).toBeGreaterThan(0.45);
    const dxf = nestDxf(r, { w: 1000, h: 500 }, new Map([["p", { fp, s: style, name: "BR" }]]));
    expect(dxf.split("\r\n8\r\nSHEET\r\n").length).toBeGreaterThan(1);
  }, 60000);
  it("interlocks L shapes (true shape) and opens sheets as needed", async () => {
    const L: Vec2[] = [[0, 0], [100, 0], [100, 20], [20, 20], [20, 100], [0, 100]];
    const r = await nest([{ id: "L", name: "L", outline: L, qty: 6 }], { sheet: { w: 130, h: 130 }, spacing: 2, margin: 0, rotations: [0, 90, 180, 270] });
    // two Ls nest into one 130 square by rotating 180° into each other's corner
    expect(r.sheets).toBe(3);
    expect(r.placements.filter((p) => p.sheet === 0).length).toBe(2);
    expect(minGap(r)).toBeGreaterThanOrEqual(2 - 1e-6);
    expect(polyDistance(L, L.map(([x, y]) => [x + 200, y] as Vec2))).toBeCloseTo(100, 9);
  }, 60000);
});
