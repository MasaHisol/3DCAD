// Degrees-of-freedom analysis of a sketch (拘束ソルバ #7):
//  - remaining DOF per entity (from the null space of the constraint Jacobian),
//  - fully / under / over-constrained status per entity,
//  - redundant (consistent but unnecessary) and conflicting constraints, each
//    with the set of constraints forming the dependency loop and a suggestion
//    of which one to delete.
// Works cluster by cluster (see `decompose` in solver.ts).

import type { SkEntity } from "../core/types";
import { buildSystem, decompose, evalR, jacobian, solve, type SolveInput, type Sys } from "./solver";

export type EntityStatus = "full" | "under" | "over";

export interface ConstraintIssue {
  /** Constraint / dimension id that is not needed (or contradicts the others). */
  owner: string;
  kind: "redundant" | "conflict";
  /** Other constraints / dimensions in the same dependency loop. */
  loop: string[];
  /** Ids to delete to fix it, best first (deleting any one of them is enough). */
  suggest: string[];
}

export interface SketchAnalysis {
  ok: boolean;
  dof: number;
  clusters: number;
  entityDof: Map<string, number>;
  status: Map<string, EntityStatus>;
  issues: ConstraintIssue[];
}

const TOL = 1e-6;

/** Gram-Schmidt basis of row vectors; `add` returns false when the row is dependent. */
class RowBasis {
  q: number[][] = [];
  add(row: number[]): boolean {
    const v = [...row];
    const n0 = Math.hypot(...v);
    if (n0 < 1e-12) return false;
    for (let pass = 0; pass < 2; pass++)
      for (const q of this.q) {
        let d = 0;
        for (let j = 0; j < v.length; j++) d += v[j] * q[j];
        for (let j = 0; j < v.length; j++) v[j] -= d * q[j];
      }
    const n = Math.hypot(...v);
    if (n < TOL * Math.max(1, n0)) return false;
    this.q.push(v.map((x) => x / n));
    return true;
  }
}

function rankOf(rows: number[][]): number {
  const b = new RowBasis();
  for (const r of rows) b.add(r);
  return b.q.length;
}

function analyzeCluster(sys: Sys, out: SketchAnalysis, maxLoop: number): number[][] {
  const n = sys.vars.length;
  const r = evalR(sys);
  const J = n ? jacobian(sys, r) : r.map(() => []);
  // rows grouped by owner, in build order
  const owners: { owner: string; rows: number[] }[] = [];
  sys.tags.forEach((t, i) => {
    const last = owners[owners.length - 1];
    if (last && last.owner === t.owner) last.rows.push(i);
    else owners.push({ owner: t.owner, rows: [i] });
  });
  const basis = new RowBasis();
  const independent: typeof owners = [];
  const dependent: { o: (typeof owners)[number]; conflict: boolean }[] = [];
  for (const o of owners) {
    let dep = false;
    for (const i of o.rows) if (!basis.add(n ? J[i] : [])) dep = true;
    const conflict = o.rows.some((i) => Math.abs(r[i]) > 1e-5);
    if (dep) dependent.push({ o, conflict });
    else independent.push(o);
  }
  for (const { o, conflict } of dependent) {
    const loop: string[] = [];
    if (owners.length <= maxLoop) {
      const rowsOf = (list: typeof owners) => list.flatMap((x) => x.rows.map((i) => J[i]));
      const without = (skip: string) => independent.filter((x) => x.owner !== skip);
      for (const cand of independent) {
        const base = rowsOf(without(cand.owner));
        if (rankOf([...base, ...o.rows.map((i) => J[i])]) > rankOf(base)) loop.push(cand.owner);
      }
    }
    const tag = sys.tags[o.rows[0]];
    out.issues.push({ owner: o.owner, kind: conflict ? "conflict" : "redundant", loop: loop.filter((x) => x !== o.owner), suggest: tag.kind === "implicit" ? loop : [o.owner, ...loop] });
  }
  // null-space projector P = I - Q^T Q; DOF of an entity = rank of P's columns of its variables
  const byEnt = new Map<string, number[]>();
  sys.varOwner.forEach((e, j) => (byEnt.get(e) ?? byEnt.set(e, []).get(e)!).push(j));
  const Q = basis.q;
  const P = (j: number) => {
    const col = new Array(n).fill(0);
    col[j] = 1;
    for (const q of Q) for (let k = 0; k < n; k++) col[k] -= q[j] * q[k];
    return col;
  };
  for (const [e, js] of byEnt) out.entityDof.set(e, rankOf(js.map(P)));
  return Q;
}

/** Analyse the sketch at its current (solved) positions. Does not modify the input. */
export function analyzeSketch(inp: SolveInput, maxLoop = 150): SketchAnalysis {
  const entities: SkEntity[] = structuredClone(inp.entities);
  const copy = { ...inp, entities };
  const res = solve(copy);
  const out: SketchAnalysis = { ok: res.ok, dof: res.dof, clusters: res.clusters ?? 1, entityDof: new Map(), status: new Map(), issues: [] };
  const parts = decompose(buildSystem(copy));
  const bases = parts.map((sys) => analyzeCluster(sys, out, maxLoop));
  const sysOf = new Map<string, number>();
  parts.forEach((sys, k) => sys.varOwner.forEach((o) => sysOf.set(o, k)));
  const combined = (ids: string[]) => combinedDof(parts, bases, sysOf, ids);
  // per-entity status: composite entities combine the DOF of their points
  const ents = new Map(entities.map((e) => [e.id, e]));
  const pd = (id: string) => out.entityDof.get(id) ?? 0;
  const over = new Set<string>();
  const tagEnts = new Map<string, string[]>();
  for (const sys of parts) sys.tags.forEach((t) => tagEnts.set(t.owner, t.ents));
  for (const is of out.issues) for (const id of [is.owner, ...is.loop]) for (const e of tagEnts.get(id) ?? []) over.add(e);
  for (const e of entities) {
    let d = 0;
    if (e.type === "point") d = pd(e.id);
    else if (e.type === "line") d = combined([e.p1, e.p2]);
    else if (e.type === "circle") d = combined([e.c, e.id]);
    else d = combined([e.c, e.p1, e.p2]);
    if (e.type !== "point") out.entityDof.set(e.id, d);
    const deps = e.type === "point" ? [e.id] : e.type === "line" ? [e.p1, e.p2] : e.type === "circle" ? [e.c, e.id] : [e.c, e.p1, e.p2];
    const isOver = deps.some((x) => over.has(x) && ents.has(x));
    out.status.set(e.id, isOver || !res.ok ? "over" : d === 0 ? "full" : "under");
  }
  return out;
}

/** DOF of a set of entities taken together (rank of the null-space projection on their variables). */
function combinedDof(parts: Sys[], bases: number[][][], sysOf: Map<string, number>, ids: string[]): number {
  let total = 0;
  for (const k of new Set(ids.map((id) => sysOf.get(id)).filter((x): x is number => x !== undefined))) {
    const sys = parts[k], Q = bases[k], n = sys.vars.length;
    const js: number[] = [];
    sys.varOwner.forEach((o, j) => ids.includes(o) && js.push(j));
    const cols = js.map((j) => {
      const col = new Array(n).fill(0);
      col[j] = 1;
      for (const q of Q) for (let m = 0; m < n; m++) col[m] -= q[j] * q[m];
      return col;
    });
    total += rankOf(cols);
  }
  return total;
}
