import { describe, expect, it } from "vitest";
import { solveAdaptive, type P2 } from "../src/analysis/adaptive";
import { plateProblem } from "../src/analysis/plate2d";
import { assembleBcsr, bcsrMul } from "../src/analysis/bcsr";
import { SymBuilder, cholesky, cholSolve, symMul } from "../src/analysis/sparseChol";
import { FEA_MATERIALS, solveFea, type FeaMesh } from "../src/analysis/fea";

const steel = FEA_MATERIALS["鋼"];

/** Quarter of a plate (half length L, half width W) with a hole of radius r at the origin; arc with n segments. */
function quarterPlate(r: number, L: number, W: number, n: number) {
  const pts: P2[] = [[r, 0], [L, 0], [L, W], [0, W], [0, r]];
  const tags: (string | null)[] = ["symY", "load", null, "symX"];
  for (let i = 1; i < n; i++) {
    const a = (Math.PI / 2) * (1 - i / n);
    pts.push([r * Math.cos(a), r * Math.sin(a)]);
    tags.push("hole");
  }
  tags.push("hole");
  const project = (_l: number, s: number, p: P2): P2 => {
    if (tags[s] !== "hole") return p;
    const d = Math.hypot(p[0], p[1]);
    return [(p[0] * r) / d, (p[1] * r) / d];
  };
  return { loops: [pts], tags: [tags], project };
}

describe("adaptive plane-stress analysis", () => {
  it("plate with a hole: Kt converges to the analytic value (≈ 3; Howland 3.03 for d/W = 0.1)", () => {
    const sigma = 10, W = 10, t = 1;
    const steps: number[] = [];
    const r = solveAdaptive(
      quarterPlate(1, 20, W, 3),
      { supports: [{ tag: "symY", ux: false, uy: true }, { tag: "symX", ux: true, uy: false }], loads: [{ tag: "load", force: [sigma * W * t, 0] }] },
      { E: steel.E, nu: steel.nu, thickness: t, targetError: 0.15, maxIterations: 20, h0: 6 },
      (s) => steps.push(s.maxS1 / sigma),
    );
    expect(r.converged).toBe(true);
    expect(r.steps.length).toBeGreaterThanOrEqual(4);
    const kt0 = steps[0], kt = steps[steps.length - 1];
    // coarse mesh misses the peak, the refined one finds it
    expect(Math.abs(kt0 - 3.03)).toBeGreaterThan(0.2);
    expect(Math.abs(kt - 3.03) / 3.03).toBeLessThan(0.015);
    expect(Math.abs(kt - 3) / 3).toBeLessThan(0.03);
    // the estimated error falls, and the refinement concentrates at the hole
    expect(r.steps[r.steps.length - 1].errorPct).toBeLessThan(r.steps[0].errorPct / 4);
    expect(Math.hypot(r.peak[0], r.peak[1] - 1)).toBeLessThan(0.1);
    let nearHole = 0;
    for (let i = 0; i < r.xy.length; i += 2) if (Math.hypot(r.xy[i], r.xy[i + 1]) < 2) nearHole++;
    expect(nearHole / (r.xy.length / 2)).toBeGreaterThan(0.25);
  }, 60000);

  it("thermal stress: clamped plate heated uniformly, σ = -E α ΔT / (1 - ν)", () => {
    const sq: P2[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    const tags = [["e", "e", "e", "e"]];
    const alpha = 12e-6, dT = 100;
    const r = solveAdaptive(
      { loops: [sq], tags },
      { supports: [{ tag: "e", ux: true, uy: true }], loads: [], thermal: { k: 50, alpha, Tref: 20, temperature: [{ tag: "e", T: 20 + dT }], flux: [], convection: [] } },
      { E: steel.E, nu: steel.nu, thickness: 1, targetError: 1, maxIterations: 2 },
    );
    const exact = (steel.E * alpha * dT) / (1 - steel.nu);
    for (const T of r.T!) expect(T).toBeCloseTo(120, 6);
    expect(r.maxVm / exact).toBeCloseTo(1, 3);
  });

  it("steady conduction: linear temperature between two edges", () => {
    const sq: P2[] = [[0, 0], [20, 0], [20, 5], [0, 5]];
    const r = solveAdaptive(
      { loops: [sq], tags: [[null, "hot", null, "cold"]] },
      { supports: [{ tag: "cold", ux: true, uy: true }], loads: [], thermal: { k: 50, alpha: 12e-6, Tref: 0, temperature: [{ tag: "hot", T: 100 }, { tag: "cold", T: 0 }], flux: [], convection: [] } },
      { E: steel.E, nu: steel.nu, thickness: 1, maxIterations: 1 },
    );
    for (let i = 0; i < r.T!.length; i++) expect(r.T![i]).toBeCloseTo((r.xy[i * 2] / 20) * 100, 6);
  });

  it("plate part (3D triangle mesh) -> 2D problem: Heywood Kt_net = 2.512 for d/W = 0.2", () => {
    const L = 150, W = 50, t = 5, dh = 10, Ft = 10000, n = 96;
    const pos: number[] = [], idx: number[] = [];
    const v = (x: number, y: number, z: number) => (pos.push(x, y, z), pos.length / 3 - 1);
    const cx = L / 2, cy = W / 2;
    const ang: number[] = [];
    for (let k = 0; k < n; k++) ang.push((k / n) * Math.PI * 2);
    for (const c of [[L, W], [0, W], [0, 0], [L, 0]]) ang.push((Math.atan2(c[1] - cy, c[0] - cx) + Math.PI * 2) % (Math.PI * 2));
    ang.sort((a, b) => a - b);
    const ring = ang.map((a) => {
      const dx = Math.cos(a), dy = Math.sin(a);
      const s = Math.min(Math.abs(L / 2 / (dx || 1e-12)), Math.abs(W / 2 / (dy || 1e-12)));
      const ox = cx + dx * s, oy = cy + dy * s, ix = cx + (dh / 2) * dx, iy = cy + (dh / 2) * dy;
      return { o: [v(ox, oy, 0), v(ox, oy, t)], i: [v(ix, iy, 0), v(ix, iy, t)] };
    });
    const xmin: number[] = [], xmax: number[] = [];
    for (let k = 0; k < ring.length; k++) {
      const A = ring[k], B = ring[(k + 1) % ring.length];
      idx.push(A.i[0], B.o[0], A.o[0], A.i[0], B.i[0], B.o[0]);
      idx.push(A.i[1], A.o[1], B.o[1], A.i[1], B.o[1], B.i[1]);
      const ax = pos[A.o[0] * 3], bx = pos[B.o[0] * 3];
      const id = idx.length / 3;
      idx.push(A.o[0], B.o[0], B.o[1], A.o[0], B.o[1], A.o[1]);
      if (Math.abs(ax) < 1e-9 && Math.abs(bx) < 1e-9) xmin.push(id, id + 1);
      if (Math.abs(ax - L) < 1e-9 && Math.abs(bx - L) < 1e-9) xmax.push(id, id + 1);
      idx.push(A.i[0], A.i[1], B.i[1], A.i[0], B.i[1], B.i[0]);
    }
    const mesh: FeaMesh = { positions: pos, indices: idx };
    const pp = plateProblem(mesh, { fixed: [xmin], loads: [{ tris: xmax, force: [Ft, 0, 0] }] });
    expect(pp.thickness).toBeCloseTo(t, 6);
    expect(pp.axes[2]).toBe(2);
    const r = solveAdaptive(pp.dom, pp.bc, { E: steel.E, nu: steel.nu, thickness: pp.thickness, targetError: 0.5, maxIterations: 15 });
    const kt = r.maxS1 / (Ft / ((W - dh) * t));
    expect(kt / 2.512).toBeGreaterThan(0.97);
    expect(kt / 2.512).toBeLessThan(1.03);
    // the peak sits on the hole edge at the net section
    expect(Math.abs(Math.hypot(r.peak[0] - cx, r.peak[1] - cy) - dh / 2)).toBeLessThan(0.1);
  }, 60000);
});

describe("solver kernels", () => {
  it("sparse Cholesky (nested dissection) solves a 2D Laplacian", () => {
    const N = 40, n = N * N, B = new SymBuilder(n);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const v = j * N + i;
        B.addFull(v, v, 4.01);
        if (i > 0) B.add(v, v - 1, -1);
        if (j > 0) B.add(v, v - N, -1);
      }
    const A = B.build();
    const b = Float64Array.from({ length: n }, (_, i) => Math.sin(i));
    const f = cholesky(A);
    const x = cholSolve(f, b);
    const y = new Float64Array(n);
    symMul(A, x, y);
    for (let i = 0; i < n; i++) expect(y[i]).toBeCloseTo(b[i], 9);
    // nested dissection keeps the fill far below the band profile (N³ = 64000)
    expect(f.nnzL).toBeLessThan(30000);
  });

  it("block CSR product equals the element-by-element product", () => {
    const KE = Float64Array.from({ length: 576 }, (_, i) => Math.cos(i * 0.37));
    // 2 x 1 x 1 elements
    const conn = Int32Array.from([0, 1, 4, 3, 6, 7, 10, 9, 1, 2, 5, 4, 7, 8, 11, 10]);
    const phi = [1, 0.5];
    const A = assembleBcsr(12, conn, 2, () => KE, (e) => phi[e]);
    const x = Float64Array.from({ length: 36 }, (_, i) => Math.sin(i));
    const y = new Float64Array(36), ref = new Float64Array(36);
    bcsrMul(A, x, y);
    for (let e = 0; e < 2; e++)
      for (let a = 0; a < 24; a++) {
        let s = 0;
        for (let b = 0; b < 24; b++) s += KE[a * 24 + b] * x[conn[e * 8 + ((b / 3) | 0)] * 3 + (b % 3)];
        ref[conn[e * 8 + ((a / 3) | 0)] * 3 + (a % 3)] += s * phi[e];
      }
    for (let i = 0; i < 36; i++) expect(y[i]).toBeCloseTo(ref[i], 10);
  });

  it("3D: direct, multigrid and matrix-free multigrid give the same result", () => {
    const v = [[0, 0, 0], [60, 0, 0], [60, 10, 0], [0, 10, 0], [0, 0, 10], [60, 0, 10], [60, 10, 10], [0, 10, 10]];
    const quads = [[0, 3, 7, 4], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7], [0, 1, 2, 3], [4, 7, 6, 5]];
    const idx = quads.flatMap((q) => [q[0], q[2], q[1], q[0], q[3], q[2]]);
    const mesh = { positions: v.flat(), indices: idx };
    const bc = { fixed: [[0, 1]], loads: [{ tris: [2, 3], force: [0, -500, 0] as [number, number, number] }] };
    const d = solveFea(mesh, bc, steel, { resolution: 24, solver: "direct" });
    const m = solveFea(mesh, bc, steel, { resolution: 24, solver: "mg" });
    const f = solveFea(mesh, bc, steel, { resolution: 24, solver: "mg", assembled: false });
    expect(d.iterations).toBe(1);
    expect(m.maxDisp / d.maxDisp).toBeCloseTo(1, 6);
    expect(m.maxVm / d.maxVm).toBeCloseTo(1, 5);
    expect(f.maxDisp / m.maxDisp).toBeCloseTo(1, 8);
    expect(f.iterations).toBe(m.iterations);
  }, 60000);
});
