// Dimension optimisation engine (寸法の最適化, stage 6).
//
// The upgrade plan names NLopt (WASM). The npm builds of NLopt bundle the whole
// library, including the LGPL Luksan algorithms, and do not let the user swap
// that part; the plan also prefers NLopt's MIT algorithms. So the two MIT
// algorithms we need are implemented here in TypeScript, following NLopt:
//  - NLOPT_LN_NELDERMEAD: derivative-free simplex search with bound constraints
//    (variables are scaled to [0, 1] and clamped, as NLopt does);
//  - NLOPT_AUGLAG: augmented Lagrangian (Powell-Hestenes-Rockafellar) for the
//    inequality constraints g(x) <= 0, with Nelder-Mead as the sub-solver.
// No NLopt code or LGPL code is bundled. Every evaluation is async (a model
// rebuild), cancellable through the AbortSignal and reported via onProgress.

export interface OptVar {
  name: string;
  lo: number;
  hi: number;
  x0: number;
}

export interface OptEval {
  /** Objective (minimised). */
  f: number;
  /** Inequality constraints, feasible when every g <= 0. */
  g: number[];
}

export interface OptOptions {
  maxEval?: number;
  /** Relative tolerance on the scaled variables (simplex size). */
  xtol?: number;
  /** Constraint feasibility tolerance (in the units of g). */
  ctol?: number;
  maximize?: boolean;
  signal?: AbortSignal;
  onProgress?(p: { evals: number; best: OptResult | null; fraction: number }): void;
}

export interface OptResult {
  x: Record<string, number>;
  f: number;
  g: number[];
  feasible: boolean;
  evals: number;
  algorithm: string;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Bound-constrained Nelder-Mead on [0,1]^n (minimises `fn`). */
export async function nelderMead(fn: (u: number[]) => Promise<number>, u0: number[], opts: { maxEval: number; xtol: number; step?: number; signal?: AbortSignal; budget: () => boolean }): Promise<{ u: number[]; f: number }> {
  const n = u0.length;
  const step = opts.step ?? 0.15;
  const pts: { u: number[]; f: number }[] = [];
  const ev = async (u: number[]) => ({ u, f: await fn(u.map(clamp01)) });
  pts.push(await ev(u0.map(clamp01)));
  for (let i = 0; i < n; i++) {
    const u = u0.slice();
    u[i] = u[i] + step <= 1 ? u[i] + step : u[i] - step;
    pts.push(await ev(u.map(clamp01)));
  }
  let iter = 0;
  while (opts.budget() && iter++ < opts.maxEval) {
    if (opts.signal?.aborted) break;
    pts.sort((a, b) => a.f - b.f);
    const size = Math.max(...pts.slice(1).map((p) => Math.max(...p.u.map((v, k) => Math.abs(v - pts[0].u[k])))));
    if (size < opts.xtol) break;
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) c[k] += pts[i].u[k] / n;
    const worst = pts[n];
    const along = (t: number) => c.map((v, k) => clamp01(v + t * (worst.u[k] - v)));
    const r = await ev(along(-1));
    if (r.f < pts[0].f) {
      const e = await ev(along(-2));
      pts[n] = e.f < r.f ? e : r;
    } else if (r.f < pts[n - 1].f) pts[n] = r;
    else {
      const k = await ev(r.f < worst.f ? along(-0.5) : along(0.5));
      if (k.f < Math.min(r.f, worst.f)) pts[n] = k;
      else {
        // shrink towards the best point
        for (let i = 1; i <= n; i++) pts[i] = await ev(pts[i].u.map((v, j) => clamp01(pts[0].u[j] + 0.5 * (v - pts[0].u[j]))));
      }
    }
  }
  pts.sort((a, b) => a.f - b.f);
  return pts[0];
}

/** Minimise (or maximise) `evaluate` over the bounded variables subject to g(x) <= 0 (AUGLAG + Nelder-Mead). */
export async function optimize(vars: OptVar[], evaluate: (x: Record<string, number>) => Promise<OptEval>, o: OptOptions = {}): Promise<OptResult> {
  if (!vars.length) throw new Error("設計変数がありません");
  for (const v of vars) if (!(v.hi > v.lo)) throw new Error(`${v.name}: 上限は下限より大きくしてください`);
  const maxEval = o.maxEval ?? 300, xtol = o.xtol ?? 1e-4, ctol = o.ctol ?? 1e-6;
  const sign = o.maximize ? -1 : 1;
  const toX = (u: number[]) => Object.fromEntries(vars.map((v, i) => [v.name, v.lo + clamp01(u[i]) * (v.hi - v.lo)]));
  const cache = new Map<string, OptEval>();
  let evals = 0;
  let best: OptResult | null = null;
  const better = (a: OptResult, b: OptResult | null) => !b || (a.feasible && !b.feasible) || (a.feasible === b.feasible && (a.feasible ? a.f * sign < b.f * sign : Math.max(...a.g, 0) < Math.max(...b.g, 0)));
  const raw = async (u: number[]): Promise<OptEval> => {
    const key = u.map((v) => v.toFixed(10)).join();
    const hit = cache.get(key);
    if (hit) return hit;
    if (o.signal?.aborted) throw Object.assign(new Error("取り消しました"), { name: "AbortError" });
    const r = await evaluate(toX(u));
    evals++;
    cache.set(key, r);
    const res: OptResult = { x: toX(u), f: r.f, g: r.g, feasible: r.g.every((g) => g <= ctol), evals, algorithm: "" };
    if (better(res, best)) best = res;
    o.onProgress?.({ evals, best, fraction: Math.min(1, evals / maxEval) });
    return r;
  };
  const u0 = vars.map((v) => clamp01((v.x0 - v.lo) / (v.hi - v.lo)));
  const e0 = await raw(u0);
  const fScale = Math.abs(e0.f) > 1e-12 ? Math.abs(e0.f) : 1;
  const gScale = e0.g.map((g) => Math.max(1e-9, Math.abs(g)) || 1);
  const m = e0.g.length;
  const lambda = new Array(m).fill(0);
  let mu = 10;
  let u = u0;
  const budget = () => evals < maxEval;
  const outer = m ? 12 : 1;
  for (let it = 0; it < outer && budget(); it++) {
    const L = async (uu: number[]) => {
      const r = await raw(uu);
      let v = (sign * r.f) / fScale;
      for (let i = 0; i < m; i++) {
        const gi = r.g[i] / gScale[i];
        const t = Math.max(0, lambda[i] + mu * gi);
        v += (t * t - lambda[i] * lambda[i]) / (2 * mu);
      }
      return v;
    };
    const step = it === 0 ? 0.15 : Math.max(0.01, 0.15 / (it + 1));
    const r = await nelderMead(L, u, { maxEval: maxEval - evals, xtol: it === outer - 1 ? xtol : Math.max(xtol, 1e-3 / (it + 1)), step, signal: o.signal, budget });
    u = r.u;
    const ev = await raw(u);
    let viol = 0;
    for (let i = 0; i < m; i++) {
      const gi = ev.g[i] / gScale[i];
      lambda[i] = Math.max(0, lambda[i] + mu * gi);
      viol = Math.max(viol, gi);
    }
    if (m && viol <= ctol && it >= 3) break;
    if (viol > 1e-4) mu *= 5;
  }
  if (o.signal?.aborted) throw Object.assign(new Error("取り消しました"), { name: "AbortError" });
  const out = best as OptResult | null;
  if (!out) throw new Error("評価できませんでした");
  return { ...out, evals, algorithm: m ? "AUGLAG + Nelder-Mead (NLopt の MIT 手法と同等)" : "Nelder-Mead (NLopt の MIT 手法と同等)" };
}

/** Splits "lhs <= rhs" / "lhs >= rhs" into g = lhs - rhs (<=) or rhs - lhs (>=). */
export function parseConstraint(text: string): { lhs: string; rhs: string; sense: "<=" | ">=" } {
  const m = /^(.*?)(<=|>=|≤|≥)(.*)$/.exec(text.trim());
  if (!m || !m[1].trim() || !m[3].trim()) throw new Error(`制約は「式 <= 値」または「式 >= 値」で書いてください: ${text}`);
  return { lhs: m[1].trim(), rhs: m[3].trim(), sense: m[2] === "<=" || m[2] === "≤" ? "<=" : ">=" };
}
