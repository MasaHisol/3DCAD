// Equations (方程式, stage 6): the parameter table seen as a dependency graph.
// Each parameter is `name = expression [unit]`; expressions may use other
// parameters, functions (sqrt, sin, if, min, max …), comparisons (<, >=, == …)
// and units (mm, cm, in, deg, rad). This module adds graph queries on top of
// core/params.ts: dependents, evaluation order and every dependency cycle.
import { references } from "../core/expr";
import type { Parameter } from "../core/types";

export interface ParamGraph {
  /** name -> parameters it uses (only names present in the table). */
  uses: Map<string, string[]>;
  /** name -> parameters that use it. */
  usedBy: Map<string, string[]>;
}

export function paramGraph(params: readonly Parameter[]): ParamGraph {
  const names = new Set(params.map((p) => p.name));
  const uses = new Map<string, string[]>();
  const usedBy = new Map<string, string[]>(params.map((p) => [p.name, []]));
  for (const p of params) {
    const deps = references(p.expr).filter((n) => names.has(n));
    uses.set(p.name, deps);
    for (const d of deps) usedBy.get(d)!.push(p.name);
  }
  return { uses, usedBy };
}

/** Every simple dependency cycle (each as the list of names, smallest name first), via Tarjan SCC. */
export function findCycles(params: readonly Parameter[]): string[][] {
  const { uses } = paramGraph(params);
  let index = 0;
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const strong = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    on.add(v);
    for (const w of uses.get(v) ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        on.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1 || (uses.get(v) ?? []).includes(v)) out.push(comp.sort());
    }
  };
  for (const p of params) if (!idx.has(p.name)) strong(p.name);
  return out;
}

/** Evaluation order (dependencies first); parameters in cycles are left out. */
export function evaluationOrder(params: readonly Parameter[]): string[] {
  const { uses } = paramGraph(params);
  const cyc = new Set(findCycles(params).flat());
  const done = new Set<string>();
  const out: string[] = [];
  const visit = (n: string, path: Set<string>) => {
    if (done.has(n) || cyc.has(n) || path.has(n)) return;
    path.add(n);
    for (const d of uses.get(n) ?? []) visit(d, path);
    path.delete(n);
    done.add(n);
    out.push(n);
  };
  for (const p of params) visit(p.name, new Set());
  return out;
}

/** Parameters whose value changes when `name` changes (transitively). */
export function dependentsOf(params: readonly Parameter[], name: string): string[] {
  const { usedBy } = paramGraph(params);
  const out = new Set<string>();
  const stack = [...(usedBy.get(name) ?? [])];
  while (stack.length) {
    const n = stack.pop()!;
    if (out.has(n)) continue;
    out.add(n);
    stack.push(...(usedBy.get(n) ?? []));
  }
  return [...out];
}

/** Parses "name = expr" lines (the 方程式 text form); `#` starts a comment. */
export function parseEquations(text: string): { name: string; expr: string; comment?: string }[] {
  const out: { name: string; expr: string; comment?: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const [body, ...rest] = raw.split("#");
    const m = /^\s*([A-Za-z_À-￿][A-Za-z0-9_À-￿]*)\s*=(?!=)\s*(.+?)\s*$/.exec(body);
    if (!m) continue;
    out.push({ name: m[1], expr: m[2], ...(rest.length ? { comment: rest.join("#").trim() } : {}) });
  }
  return out;
}

export function formatEquations(params: readonly Parameter[]): string {
  return params.map((p) => `${p.name} = ${p.expr}${p.comment ? `  # ${p.comment}` : ""}`).join("\n");
}
