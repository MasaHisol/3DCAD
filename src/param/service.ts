// Stage 6 parametric services used by the dialogs and the e2e tests: rebuilding a
// variant document in its own kernel engine, switching / exporting
// configurations and running the dimension optimiser as a job.
import type { App } from "../app";
import { evaluate } from "../core/expr";
import { jobs } from "../core/jobs";
import { evaluateParams } from "../core/params";
import { prepareDocument, resolveDocument } from "../core/resolve";
import type { PartDocument } from "../core/types";
import type { BodyMesh, MassProps } from "../kernel/protocol";
import { FEA_VARIABLES, feaRequest, joinMeshes, solveStatic, usesFea, type FeaResponse, type FeaSpec } from "./feaObjective";
import { zipStore } from "../io/zip";
import { applyConfig, configVariant } from "./config";
import { optimize, parseConstraint, type OptResult } from "./optimize";

/** Rebuilds `doc` in the kernel engine `key` (the open model is not touched). */
export async function rebuildVariant(app: App, doc: PartDocument, key: string): Promise<{ bodies: number; errors: Record<string, string>; meshes: BodyMesh[] }> {
  const d = structuredClone(doc);
  const values = evaluateParams(d.params);
  const bad = d.params.find((p) => p.error);
  if (bad) throw new Error(`${bad.name}: ${bad.error}`);
  prepareDocument(d, values);
  const resolved = resolveDocument(d, values);
  const res = await app.kernel.rebuildKey(key, resolved.features);
  return { bodies: res.bodies.length, errors: { ...resolved.errors, ...res.errors }, meshes: res.bodies };
}

export async function variantMass(app: App, doc: PartDocument, key: string): Promise<MassProps & { mass: number; meshes: BodyMesh[] }> {
  const r = await rebuildVariant(app, doc, key);
  if (!r.bodies) throw new Error(Object.values(r.errors)[0] ?? "形状がありません");
  const mp = await app.kernel.massPropsKey(key);
  return { ...mp, mass: (mp.volume / 1000) * doc.material.density, meshes: r.meshes };
}

/** Makes configuration `index` active in the open part (one undo step). */
export function switchConfig(app: App, index: number) {
  const row = app.store.doc.family?.rows[index];
  if (!row) throw new Error(`構成 ${index + 1} がありません`);
  app.store.mutate(`構成「${row.name}」`, (d) => applyConfig(d, index));
}

/** STEP / STL of every configuration, zipped (one file per part number). */
export async function exportConfigs(app: App, format: "step" | "stl" = "step"): Promise<{ name: string; bytes: Uint8Array; files: string[] }> {
  const doc = app.store.doc;
  const rows = doc.family?.rows ?? [];
  if (!rows.length) throw new Error("構成がありません");
  const files: [string, Uint8Array][] = [];
  const key = "cfg-export";
  try {
    for (let i = 0; i < rows.length; i++) {
      const v = configVariant(doc, i);
      await rebuildVariant(app, v, key);
      const buf = await app.kernel.job<ArrayBuffer>(`${format.toUpperCase()} 書き出し (${v.name})`, { kind: "export", format, name: v.name, key });
      files.push([`${v.name}.${format === "step" ? "step" : "stl"}`, new Uint8Array(buf)]);
    }
  } finally {
    void app.kernel.dropEngine(key).catch(() => undefined);
  }
  return { name: `${doc.name}_構成.zip`, bytes: zipStore(files), files: files.map((f) => f[0]) };
}

// ------------------------------------------------------------ optimizer ---
export interface OptSpec {
  vars: { name: string; lo: number; hi: number }[];
  /** Expression of mass (g), volume (mm³), area (mm²), bx / by / bz (bounding box, mm) and the parameters. */
  objective: string;
  maximize?: boolean;
  /** "expr <= value" / "expr >= value" in the same variables. */
  constraints: string[];
  maxEval?: number;
  /** Structural conditions for the FEA variables compliance / stress / disp (stage 7). */
  fea?: FeaSpec;
}

export const OPT_VARIABLES = ["mass", "volume", "area", "bx", "by", "bz", ...FEA_VARIABLES];

export function runOptimization(app: App, spec: OptSpec, onProgress?: (evals: number, best: OptResult | null) => void, signal?: AbortSignal): Promise<OptResult> {
  const base = structuredClone(app.store.doc);
  const cons = spec.constraints.filter((c) => c.trim()).map(parseConstraint);
  const values0 = evaluateParams(structuredClone(base.params));
  const vars = spec.vars.map((v) => {
    if (!base.params.some((p) => p.name === v.name)) throw new Error(`パラメータ「${v.name}」がありません`);
    return { ...v, x0: Math.min(v.hi, Math.max(v.lo, values0.get(v.name) ?? (v.lo + v.hi) / 2)) };
  });
  const key = "optimize";
  const needFea = usesFea([spec.objective, ...spec.constraints]);
  if (needFea && !spec.fea) throw new Error("compliance / stress / disp を使うには解析条件 (固定面・荷重面・荷重) を指定してください");
  return jobs.run({
    title: "寸法の最適化",
    pool: "compute",
    priority: "background",
    signal,
    run: async (ctx) => {
      try {
        return await optimize(
          vars,
          async (x) => {
            const d = structuredClone(base);
            for (const p of d.params) if (p.name in x) p.expr = String(x[p.name]);
            const mp = await variantMass(app, d, key);
            const vals = evaluateParams(d.params);
            let fr: FeaResponse | null = null;
            if (needFea && spec.fea) fr = await solveStatic(feaRequest(joinMeshes(mp.meshes), spec.fea), ctx.signal);
            const scope = (n: string) => {
              if (fr && n in fr) return fr[n as keyof FeaResponse];
              const m: Record<string, number> = { mass: mp.mass, volume: mp.volume, area: mp.area, bx: mp.bbox[1][0] - mp.bbox[0][0], by: mp.bbox[1][1] - mp.bbox[0][1], bz: mp.bbox[1][2] - mp.bbox[0][2] };
              return n in m ? m[n] : vals.get(n);
            };
            const f = evaluate(spec.objective, scope);
            const g = cons.map((c) => {
              const l = evaluate(c.lhs, scope), r = evaluate(c.rhs, scope);
              return c.sense === "<=" ? l - r : r - l;
            });
            return { f, g };
          },
          {
            maxEval: spec.maxEval ?? 300,
            maximize: spec.maximize,
            signal: ctx.signal,
            onProgress: (p) => {
              ctx.progress(p.fraction, `評価 ${p.evals} 回`);
              onProgress?.(p.evals, p.best);
            },
          },
        );
      } finally {
        void app.kernel.dropEngine(key).catch(() => undefined);
      }
    },
  });
}

/** Writes an optimisation result into the parameter table (one undo step). */
export function applyOptResult(app: App, x: Record<string, number>, digits = 4) {
  app.store.mutate("最適化の結果を適用", (d) => {
    for (const p of d.params) if (p.name in x) p.expr = String(Number(x[p.name].toFixed(digits)));
  });
}
