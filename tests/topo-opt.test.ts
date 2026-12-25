// Stage 7 形状最適化: SIMP benchmarks (cantilever / MBB-like) with the density filter,
// OC and MMA updates and the manufacturing constraints.
import { describe, expect, it } from "vitest";
import { FEA_MATERIALS, type FeaMesh } from "../src/analysis/fea";
import { smoothSurface, solveTopology, surfaceNets, type TopoOptions, type TopoResult } from "../src/analysis/topo";

function box(lx: number, ly: number, lz: number) {
  const v = [[0, 0, 0], [lx, 0, 0], [lx, ly, 0], [0, ly, 0], [0, 0, lz], [lx, 0, lz], [lx, ly, lz], [0, ly, lz]];
  const quads: Record<string, number[]> = { xmin: [0, 3, 7, 4], xmax: [1, 5, 6, 2], ymin: [0, 4, 5, 1], ymax: [3, 2, 6, 7], zmin: [0, 1, 2, 3], zmax: [4, 7, 6, 5] };
  const idx: number[] = [], faces: Record<string, number[]> = {};
  let t = 0;
  for (const [k, q] of Object.entries(quads)) {
    idx.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    faces[k] = [t, t + 1];
    t += 2;
  }
  return { mesh: { positions: v.flat(), indices: idx } as FeaMesh, faces };
}

/** 2D-like cantilever 60 × 20 (× 4 thick, extruded), fixed at x = 0, tip load on x = 60. */
const cantilever = (o: Partial<TopoOptions>) => {
  const { mesh, faces } = box(60, 20, 4);
  return solveTopology(mesh, { fixed: [faces.xmin], loads: [{ tris: faces.xmax, force: [0, -100, 0] }] }, FEA_MATERIALS["鋼"], { resolution: 30 }, { volFrac: 0.5, iterations: 40, ...o });
};
/** Mean density of grid rows j (all i in [i0, i1), all k). */
const rowMean = (r: TopoResult, j: number, i0: number, i1: number) => {
  const [nx, ny, nz] = r.dims;
  let s = 0, n = 0;
  for (let k = 0; k < nz; k++) for (let i = i0; i < i1; i++) (s += r.density[(k * ny + j) * nx + i]), n++;
  return s / n;
};
const monotone = (h: number[], from = 1, tol = 0.01) => h.slice(from).every((c, i) => c <= h[from + i - 1] * (1 + tol));

describe("topology optimisation benchmarks", () => {
  it("cantilever (density filter + OC): monotone compliance, volume met, flanges at the support", () => {
    const r = cantilever({ filter: "density", extrusion: "z" });
    expect(r.volumeFraction).toBeCloseTo(0.5, 2);
    expect(monotone(r.history)).toBe(true);
    expect(r.history.at(-1)!).toBeLessThan(r.history[0] * 0.5);
    const ny = r.dims[1], third = Math.floor(r.dims[0] / 3);
    // the known optimum: top and bottom chords carry the bending moment near the support, the neutral axis is light
    const outer = (rowMean(r, 0, 1, third) + rowMean(r, ny - 1, 1, third)) / 2;
    const mid = rowMean(r, Math.floor(ny / 2), 1, third);
    expect(outer).toBeGreaterThan(0.8);
    expect(mid).toBeLessThan(outer - 0.3);
    // extrusion: identical along z
    const [nx, , nz] = r.dims;
    let dz = 0;
    for (let k = 1; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) dz = Math.max(dz, Math.abs(r.density[(k * ny + j) * nx + i] - r.density[j * nx + i]));
    expect(dz).toBeLessThan(1e-6);
  }, 300000);

  it("MMA with symmetry: converges to the same layout, exactly symmetric about the mid plane", () => {
    const r = cantilever({ update: "mma", filter: "density", symmetry: ["y"], extrusion: "z" });
    expect(r.volumeFraction).toBeCloseTo(0.5, 2);
    expect(monotone(r.history, 2, 0.02)).toBe(true);
    const [nx, ny, nz] = r.dims;
    let asym = 0;
    for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const a = r.used ? r.density[(k * ny + j) * nx + i] : 0;
      asym = Math.max(asym, Math.abs(a - r.density[(k * ny + (ny - 1 - j)) * nx + i]));
    }
    expect(asym).toBeLessThan(1e-6);
    expect(r.stiffnessRatio).toBeGreaterThan(0.3);
  }, 300000);

  it("draw direction: no undercut — density never rises going up the pull axis", () => {
    const r = cantilever({ draw: "y", iterations: 15 });
    const [nx, ny, nz] = r.dims;
    let bad = 0;
    for (let k = 0; k < nz; k++) for (let i = 1; i < nx - 1; i++) for (let j = 1; j < ny - 1; j++) if (r.density[(k * ny + j) * nx + i] > r.density[(k * ny + j - 1) * nx + i] + 1e-9) bad++;
    expect(bad).toBe(0);
    expect(r.volumeFraction).toBeCloseTo(0.5, 2);
  }, 300000);

  it("Taubin smoothing keeps the volume of the iso-surface", () => {
    const N = 8;
    const f = new Float32Array(N * N * N);
    for (let k = 1; k < 7; k++) for (let j = 1; j < 7; j++) for (let i = 1; i < 7; i++) f[(k * N + j) * N + i] = 1;
    const s = surfaceNets(f, [N, N, N], [0, 0, 0], 1, 0.5);
    const vol = (p: Float32Array, ix: Uint32Array) => {
      let v = 0;
      for (let t = 0; t < ix.length; t += 3) {
        const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
        v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
      }
      return v;
    };
    const v0 = vol(s.positions, s.indices), v1 = vol(smoothSurface(s, 6).positions, s.indices);
    expect(Math.abs(v1 - v0) / v0).toBeLessThan(0.1);
  });
});
