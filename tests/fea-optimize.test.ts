// Stage 7: size optimisation of a parameter driven by FEA results.
import { describe, expect, it } from "vitest";
import type { FeaMesh } from "../src/analysis/fea";
import { optimize } from "../src/param/optimize";
import { boxFaceTris, feaRequest, solveStatic, usesFea } from "../src/param/feaObjective";

const beam = (L: number, W: number, T: number): FeaMesh => {
  const v = [[0, 0, 0], [L, 0, 0], [L, W, 0], [0, W, 0], [0, 0, T], [L, 0, T], [L, W, T], [0, W, T]];
  const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
  const idx: number[] = [];
  for (const q of quads) idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
  return { positions: v.flat(), indices: idx };
};
const spec = { fixed: "xmin", load: "xmax", force: [0, 0, -200], elements: 1500 } as const;
const resp = (T: number) => solveStatic(feaRequest(beam(80, 10, T), { ...spec, force: [...spec.force] }));

describe("FEA-driven size optimisation", () => {
  it("bounding-box faces pick the right triangles", () => {
    expect(boxFaceTris(beam(80, 10, 5), "xmin")).toEqual([0, 1]);
    expect(boxFaceTris(beam(80, 10, 5), "zmax")).toEqual([10, 11]);
    expect(usesFea(["mass + 2", "stress <= 100"])).toBe(true);
    expect(usesFea(["mass", "bx"])).toBe(false);
  });

  it("thickness for a displacement limit: compliance falls with T, the optimum meets the limit", async () => {
    const a = await resp(6), b = await resp(10);
    expect(b.compliance).toBeLessThan(a.compliance);
    // limit = displacement of the T = 8 beam -> minimum thickness ≈ 8
    const limit = (await resp(8)).disp;
    const r = await optimize([{ name: "T", lo: 4, hi: 14, x0: 12 }], async (x) => ({ f: x.T, g: [(await resp(x.T)).disp - limit] }), { maxEval: 60, ctol: limit * 0.01 });
    expect(r.feasible).toBe(true);
    expect(r.x.T).toBeGreaterThan(7.3);
    expect(r.x.T).toBeLessThan(8.6);
  }, 120000);
});
