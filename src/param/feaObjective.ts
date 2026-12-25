// Stage 7 寸法・形状の最適化 driven by FEA: the dimension optimiser (optimize.ts)
// can use the structural response of every rebuilt variant — compliance (N·mm),
// maximum von Mises stress (MPa) and maximum displacement (mm) — as objective or
// constraint variables. Supports and loads are given by bounding-box faces
// (xmin … zmax) so they follow the geometry when the parameters change.
import { FEA_MATERIALS, solveFea, type FeaBoundary, type FeaMaterial, type FeaMesh, type FeaOptions, type FeaResult } from "../analysis/fea";
import type { FeaRequest } from "../analysis/worker";

export type BoxFace = "xmin" | "xmax" | "ymin" | "ymax" | "zmin" | "zmax";
export const BOX_FACES: BoxFace[] = ["xmin", "xmax", "ymin", "ymax", "zmin", "zmax"];

export interface FeaSpec {
  fixed: BoxFace;
  load: BoxFace;
  /** Total force (N). */
  force: [number, number, number];
  /** Key of FEA_MATERIALS (default 鋼). */
  material?: string;
  /** Element budget per evaluation (default 4000). */
  elements?: number;
}

export const FEA_VARIABLES = ["compliance", "stress", "disp"];

/** True when an expression uses one of the FEA variables. */
export const usesFea = (exprs: string[]) => exprs.some((e) => FEA_VARIABLES.some((v) => new RegExp(`\\b${v}\\b`).test(e)));

/** Triangle mesh of display bodies (positions / indices). */
export function joinMeshes(bodies: { positions: Float32Array; indices: Uint32Array }[]): { positions: Float32Array; indices: Uint32Array } {
  let nv = 0, nt = 0;
  for (const b of bodies) (nv += b.positions.length), (nt += b.indices.length);
  const positions = new Float32Array(nv), indices = new Uint32Array(nt);
  let v = 0, t = 0;
  for (const b of bodies) {
    positions.set(b.positions, v);
    for (let i = 0; i < b.indices.length; i++) indices[t + i] = b.indices[i] + v / 3;
    v += b.positions.length;
    t += b.indices.length;
  }
  return { positions, indices };
}

/** Triangles lying on the bounding-box face `f` (normal along the axis, centroid on the plane). */
export function boxFaceTris(m: FeaMesh, f: BoxFace): number[] {
  const P = m.positions, I = m.indices;
  const ax = { x: 0, y: 1, z: 2 }[f[0] as "x" | "y" | "z"], max = f.endsWith("max");
  let lo = Infinity, hi = -Infinity, diag = 0;
  const bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) (bmin[k] = Math.min(bmin[k], P[i + k])), (bmax[k] = Math.max(bmax[k], P[i + k]));
  lo = bmin[ax];
  hi = bmax[ax];
  diag = Math.hypot(bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]);
  const plane = max ? hi : lo, tol = 1e-4 * diag + 1e-6;
  const out: number[] = [];
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    if ([a, b, c].every((q) => Math.abs(P[q + ax] - plane) < tol)) out.push(t);
  }
  return out;
}

export function feaRequest(mesh: FeaMesh, spec: FeaSpec): { mesh: FeaMesh; bc: FeaBoundary; mat: FeaMaterial; opt: FeaOptions } {
  const fixed = boxFaceTris(mesh, spec.fixed), load = boxFaceTris(mesh, spec.load);
  if (!fixed.length) throw new Error(`固定面 (${spec.fixed}) が見つかりません`);
  if (!load.length) throw new Error(`荷重面 (${spec.load}) が見つかりません`);
  return { mesh, bc: { fixed: [fixed], loads: [{ tris: load, force: spec.force }] }, mat: FEA_MATERIALS[spec.material ?? "鋼"] ?? FEA_MATERIALS["鋼"], opt: { targetElements: spec.elements ?? 4000 } };
}

export interface FeaResponse {
  compliance: number;
  stress: number;
  disp: number;
}

export const responseOf = (r: FeaResult): FeaResponse => ({ compliance: r.compliance ?? NaN, stress: r.maxVm, disp: r.maxDisp });

/** Static FEA in the analysis worker (the main thread stays responsive); falls back to the same thread. */
export function solveStatic(req: Omit<FeaRequest, "kind">, signal?: AbortSignal): Promise<FeaResponse> {
  if (typeof Worker === "undefined") return Promise.resolve(responseOf(solveFea(req.mesh, req.bc, req.mat, req.opt)));
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL("../analysis/worker.ts", import.meta.url), { type: "module" });
    const stop = () => (w.terminate(), reject(Object.assign(new Error("取り消しました"), { name: "AbortError" })));
    signal?.addEventListener("abort", stop, { once: true });
    w.onmessage = (e: MessageEvent<{ result?: FeaResult; error?: string; progress?: unknown }>) => {
      if (e.data.progress) return;
      signal?.removeEventListener("abort", stop);
      w.terminate();
      if (e.data.error || !e.data.result) reject(new Error(e.data.error ?? "解析できませんでした"));
      else resolve(responseOf(e.data.result));
    };
    w.onerror = (e) => (w.terminate(), reject(new Error(e.message)));
    w.postMessage({ ...req, kind: "static" } satisfies FeaRequest);
  });
}
