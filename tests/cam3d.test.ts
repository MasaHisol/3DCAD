// Stage 7 3-axis CAM: drop-cutter, operations, simulation, gouge check, post.
import { describe, expect, it } from "vitest";
import { dropCutter, shapeOf, TriIndex, type Cutter } from "../src/cam/mill/cutter";
import { parallelFinish, rough, waterline, type MillOp, type OpContext } from "../src/cam/mill/ops";
import { DEFAULT_OPS, postOps, runPlan, TOOL_LIBRARY } from "../src/cam/mill/plan";
import { cycleTime, DEFAULT_POST, postGcode } from "../src/cam/mill/post";
import { checkGouge } from "../src/cam/mill/sim";

const ball: Cutter = { kind: "ball", d: 6 }, flat: Cutter = { kind: "flat", d: 6 }, bull: Cutter = { kind: "bull", d: 6, cr: 1 };
const mesh = (tris: number[][][]) => new TriIndex(tris.flat(2), Array.from({ length: tris.length * 3 }, (_, i) => i));

/** Hemisphere of radius Rs on a 50 × 50 plate (z = 0), centred at the origin. */
function hemisphere(Rs = 10, nLat = 24, nLon = 64) {
  const tris: number[][][] = [];
  const P = (i: number, j: number) => {
    const th = (Math.PI / 2) * (i / nLat), ph = (2 * Math.PI * j) / nLon;
    return [Rs * Math.cos(th) * Math.cos(ph), Rs * Math.cos(th) * Math.sin(ph), Rs * Math.sin(th)];
  };
  for (let i = 0; i < nLat; i++)
    for (let j = 0; j < nLon; j++) {
      tris.push([P(i, j), P(i, j + 1), P(i + 1, j + 1)]);
      if (i < nLat - 1) tris.push([P(i, j), P(i + 1, j + 1), P(i + 1, j)]);
    }
  tris.push([[-25, -25, 0], [25, -25, 0], [25, 25, 0]], [[-25, -25, 0], [25, 25, 0], [-25, 25, 0]]);
  return tris;
}

describe("drop-cutter", () => {
  const plane = mesh([[[-20, -20, 5], [20, -20, 5], [20, 20, 5]], [[-20, -20, 5], [20, 20, 5], [-20, 20, 5]]]);
  it("flat face: every cutter rests on it", () => {
    for (const c of [ball, flat, bull]) expect(dropCutter(plane, shapeOf(c), 1, 2)).toBeCloseTo(5, 9);
  });
  it("45° slope z = x: facet contact heights", () => {
    const s = mesh([[[-20, -20, -20], [20, -20, 20], [20, 20, 20]], [[-20, -20, -20], [20, 20, 20], [-20, 20, -20]]]);
    const R = 3, r2 = Math.SQRT2;
    expect(dropCutter(s, shapeOf(ball), 0, 0)).toBeCloseTo(R * r2 - R, 9);
    expect(dropCutter(s, shapeOf(flat), 0, 0)).toBeCloseTo(R, 9);
    // bull nose R3 r1: ring radius a = 2 -> a + r·√2 - r
    expect(dropCutter(s, shapeOf(bull), 0, 0)).toBeCloseTo(2 + r2 - 1, 9);
  });
  it("edge contact: top edge of a vertical wall", () => {
    const wall = mesh([[[0, -20, 0], [0, 20, 5], [0, -20, 5]], [[0, -20, 0], [0, 20, 0], [0, 20, 5]]]);
    for (const d of [0, 1, 1.5, 2.5, 2.9]) {
      expect(dropCutter(wall, shapeOf(ball), d, 0)).toBeCloseTo(5 + Math.sqrt(9 - d * d) - 3, 7);
      expect(dropCutter(wall, shapeOf(flat), d, 0)).toBeCloseTo(5, 9);
      expect(dropCutter(wall, shapeOf(bull), d, 0)).toBeCloseTo(d <= 2 ? 5 : 5 - 1 + Math.sqrt(1 - (d - 2) ** 2), 7);
    }
    expect(dropCutter(wall, shapeOf(ball), 3.1, 0)).toBe(-Infinity);
  });
  it("hemisphere: ball tip on the pole and on the flank", () => {
    const h = new TriIndex(hemisphere().flat(2), Array.from({ length: hemisphere().length * 3 }, (_, i) => i));
    expect(dropCutter(h, shapeOf(ball), 0, 0)).toBeCloseTo(10, 1);
    // ball centre at distance 13 from the sphere centre
    const x = 6;
    expect(dropCutter(h, shapeOf(ball), x, 0)).toBeCloseTo(Math.sqrt(169 - x * x) - 3, 1);
  });
});

describe("3-axis operations", () => {
  const tris = hemisphere();
  const ix = new TriIndex(tris.flat(2), Array.from({ length: tris.length * 3 }, (_, i) => i));
  const ctx = (c: Cutter): OpContext => ({ ix, cutter: c, stock: { min: [-20, -20, 0], max: [20, 20, 12] }, safeZ: 20, floorZ: 0 });
  const op = (kind: MillOp["kind"], o: Partial<MillOp> = {}): MillOp => ({ kind, tool: "", stepover: 1, stepdown: 1, allowance: 0, ...o });
  /** Smallest distance from the ball centre to the sphere centre over all cutting points, minus 13. */
  const sphereClear = (moves: { rapid: boolean; p: number[] }[]) => Math.min(...moves.filter((m) => !m.rapid).map((m) => Math.hypot(m.p[0], m.p[1], m.p[2] + 3) - 13));

  it("parallel finish on a hemisphere: no gouge (exact check and analytic sphere)", () => {
    const m = parallelFinish(ctx(ball), op("parallel", { stepover: 1 }));
    expect(m.length).toBeGreaterThan(100);
    const g = checkGouge(ix, ball, m, 0.01);
    expect(g.gouges).toBe(0);
    expect(g.minClearance).toBeGreaterThan(-0.01);
    // tessellation error of the inscribed sphere mesh only
    expect(sphereClear(m)).toBeGreaterThan(-0.05);
    // and it does touch the surface (finishing, not air cutting)
    expect(Math.min(...m.filter((x) => !x.rapid).map((x) => x.p[2]))).toBeCloseTo(0, 6);
  }, 60000);

  it("waterline and roughing: no gouge, roughing leaves the allowance", () => {
    const w = waterline(ctx(ball), op("waterline", { stepdown: 2, stepover: 0.5 }));
    expect(checkGouge(ix, ball, w).gouges).toBe(0);
    expect(new Set(w.filter((m) => !m.rapid).map((m) => m.p[2].toFixed(3))).size).toBeGreaterThan(3);
    const r = rough(ctx(flat), op("rough", { stepover: 3, stepdown: 3, allowance: 0.5 }));
    const g = checkGouge(ix, flat, r);
    expect(g.gouges).toBe(0);
    expect(g.minClearance).toBeGreaterThan(0.45);
  }, 60000);

  it("whole plan: simulation shows no overcut, G-code and cycle time", () => {
    const setup = { tools: TOOL_LIBRARY, ops: DEFAULT_OPS.map((o) => ({ ...o, enabled: o.kind !== "contour" })), margin: { xy: 2, top: 2 }, clearance: 5 };
    const r = runPlan(tris.flat(2), Array.from({ length: tris.length * 3 }, (_, i) => i), setup);
    expect(r.gouges).toBe(0);
    expect(r.overcut).toBe(0);
    expect(r.ops.length).toBe(3);
    // only the inside corner where the sphere meets the plate (unreachable for R3) keeps material
    expect(r.maxRemaining).toBeLessThan(3);
    expect(r.nearNetFraction).toBeGreaterThan(0.9);
    expect(r.totalTime).toBeGreaterThan(0);
    const ops = postOps(r);
    const g = postGcode("TEST", ops, r.stock.max[2], r.safeZ, DEFAULT_POST);
    expect(g).toMatch(/^%\nO0001 \(TEST\)/);
    expect(g).toContain("T1 M06");
    expect(g).toContain("T4 M06");
    expect(g).toContain("G43 H4");
    expect(g.trim().endsWith("M30\n%")).toBe(true);
    // Z0 = top of the stock: no cutting move above it after the first level, deepest = -(12 + 2)
    const zs = [...g.matchAll(/Z(-?\d+\.\d*)/g)].map((m) => Number(m[1]));
    expect(Math.min(...zs)).toBeCloseTo(-12, 3);
    expect(cycleTime(ops, DEFAULT_POST)).toBeCloseTo(r.totalTime, 6);
  }, 120000);
});
