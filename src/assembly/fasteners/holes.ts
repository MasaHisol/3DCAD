// Hole recognition on an assembly: holes of every placed part (hole features,
// cylinder cuts, extruded circle cuts) in assembly coordinates, grouped into
// coaxial chains through stacked parts, with the thread / clearance information.
import { evaluateParams, evalWith } from "../../core/params";
import { prepareDocument } from "../../core/resolve";
import { clearanceHole, threadByName } from "../../core/threads";
import type { PartDocument, PlaneDef, SkPoint, Vec3 } from "../../core/types";
import type { AssemblyDocument } from "../types";

export type Box = [Vec3, Vec3];

export interface LocalHole {
  /** Entry point on the sketch plane (part coordinates). */
  point: Vec3;
  /** Unit direction into the material. */
  dir: Vec3;
  dia: number;
  /** Infinity for through holes. */
  depth: number;
  /** Thread designation when tapped ("M6"); clearance holes carry the bolt size in `size`. */
  thread?: string;
  size?: string;
  /** Counterbore (bolt head sits at its bottom). */
  cbDepth?: number;
  source: string;
}

export interface AsmHole {
  comp: string;
  /** Axis point at t = 0 and unit direction (assembly coordinates). */
  origin: Vec3;
  dir: Vec3;
  /** Axial extent [t0, t1] of the hole in the part (along dir from origin). */
  t0: number;
  t1: number;
  dia: number;
  thread?: string;
  size?: string;
  cbDepth?: number;
  source: string;
}

export interface HoleChain {
  holes: AsmHole[];
  origin: Vec3;
  dir: Vec3;
  /** Axial extent of the stack, entry (t0) to exit (t1). */
  t0: number;
  t1: number;
  /** Clamped length (sum of clearance-hole lengths when the chain ends in a tapped hole). */
  grip: number;
  /** Nominal bolt diameter (mm) and its designation. */
  d: number;
  size: string;
  /** Ends in a tapped (blind or through) hole: screw, no nut. */
  tapped: boolean;
  /** Length of thread available in the tapped part. */
  tapLength: number;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => mul(a, 1 / (Math.hypot(...a) || 1));
const onPlane = (p: PlaneDef, u: number, v: number): Vec3 => add(p.origin, add(mul(p.xDir, u), mul(cross(p.normal, p.xDir), v)));

/** Holes of a part document (part coordinates). */
export function partHoles(src: PartDocument): LocalHole[] {
  const doc = structuredClone(src);
  const values = evaluateParams(doc.params);
  try {
    prepareDocument(doc, values);
  } catch {
    /* work planes unresolved: use the stored planes */
  }
  const ev = (e: string) => {
    const v = evalWith(values, e);
    return Number.isFinite(v) ? v : 0;
  };
  const out: LocalHole[] = [];
  const end = doc.endOfPart ?? doc.features.length;
  doc.features.slice(0, end).forEach((f) => {
    if (f.suppressed) return;
    if (f.type === "hole") {
      const sk = doc.features.find((x) => x.id === f.sketch);
      if (!sk || sk.type !== "sketch") return;
      const pts = sk.entities.filter((e): e is SkPoint => e.type === "point" && !e.construction && (!f.points.length || f.points.includes(e.id)));
      const n = unit(f.flip ? sk.plane.normal : mul(sk.plane.normal, -1));
      const tapped = f.standard === "tapped";
      const cb = f.holeType === "counterbore" ? ev(f.cbDepth) : 0;
      for (const p of pts)
        out.push({
          point: onPlane(sk.plane, p.x, p.y),
          dir: n,
          dia: ev(f.diameter),
          depth: f.through ? Infinity : ev(f.depth),
          ...(tapped && f.size ? { thread: f.size } : {}),
          ...(!tapped && f.size ? { size: f.size } : {}),
          ...(cb > 0 ? { cbDepth: cb } : {}),
          source: f.name,
        });
    } else if (f.type === "cylinder" && f.op === "cut") {
      out.push({ point: onPlane(f.plane, f.center[0], f.center[1]), dir: unit(f.plane.normal), dia: ev(f.a), depth: ev(f.c), source: f.name });
    } else if (f.type === "extrude" && f.op === "cut") {
      const sk = doc.features.find((x) => x.id === f.sketch);
      if (!sk || sk.type !== "sketch") return;
      // only sketches made of circles alone are holes (a circle inside a profile is the outline)
      const curves = sk.entities.filter((e) => e.type !== "point" && !e.construction);
      if (!curves.length || curves.some((e) => e.type !== "circle")) return;
      const n = unit(f.flip ? mul(sk.plane.normal, -1) : sk.plane.normal);
      for (const c of curves) {
        if (c.type !== "circle") continue;
        const cp = sk.entities.find((e): e is SkPoint => e.id === c.c && e.type === "point");
        if (!cp) continue;
        const point = onPlane(sk.plane, cp.x, cp.y);
        if (f.extent === "symmetric") {
          const d = ev(f.distance);
          out.push({ point: sub(point, mul(n, d / 2)), dir: n, dia: 2 * c.r, depth: d, source: f.name });
        } else out.push({ point, dir: n, dia: 2 * c.r, depth: f.extent === "through" ? Infinity : ev(f.distance), source: f.name });
      }
    }
  });
  return out;
}

/** Ray / box slab clip: parameter interval of p + t·d inside the box. */
function clip(p: Vec3, d: Vec3, box: Box): [number, number] | null {
  let lo = -Infinity, hi = Infinity;
  for (let i = 0; i < 3; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      if (p[i] < box[0][i] - 1e-6 || p[i] > box[1][i] + 1e-6) return null;
      continue;
    }
    let a = (box[0][i] - p[i]) / d[i], b = (box[1][i] - p[i]) / d[i];
    if (a > b) [a, b] = [b, a];
    lo = Math.max(lo, a);
    hi = Math.min(hi, b);
  }
  return hi > lo ? [lo, hi] : null;
}

const xf = (m: number[], p: Vec3): Vec3 => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]];
const xd = (m: number[], d: Vec3): Vec3 => unit([m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]);

/**
 * Holes of every visible component in assembly coordinates. `boxOf` gives a
 * part's local bounding box (through holes end at the part's boundary).
 */
export function assemblyHoles(asm: AssemblyDocument, boxOf: (partId: string) => Box | null, comps?: Set<string>): AsmHole[] {
  const cache = new Map<string, LocalHole[]>();
  const out: AsmHole[] = [];
  for (const c of asm.components) {
    if (c.visible === false || (comps && !comps.has(c.id))) continue;
    const part = asm.parts.find((p) => p.id === c.partId);
    if (!part?.doc || part.doc.iprops?.["標準部品"] === "はい") continue;
    if (!cache.has(part.id)) cache.set(part.id, partHoles(part.doc));
    const box = boxOf(part.id);
    for (const h of cache.get(part.id)!) {
      const iv = box ? clip(h.point, h.dir, box) : null;
      // the hole runs from its entry (or where the line enters the part) to depth / the far side
      const t0 = Math.max(0, iv ? iv[0] : 0);
      const t1 = Math.min(Number.isFinite(h.depth) ? h.depth : Infinity, iv ? iv[1] : h.depth);
      if (!(t1 - t0 > 1e-6) || !Number.isFinite(t1)) continue;
      const origin = xf(c.matrix, h.point), dir = xd(c.matrix, h.dir);
      out.push({ comp: c.id, origin, dir, t0, t1, dia: h.dia, thread: h.thread, size: h.size, cbDepth: h.cbDepth, source: h.source });
    }
  }
  return out;
}

/** Nominal metric size for a hole: its thread, its stored bolt size, or the ISO 273 clearance it fits. */
export function nominalOf(h: Pick<AsmHole, "dia" | "thread" | "size">): number | null {
  const t = h.thread ?? h.size;
  if (t) {
    const ts = threadByName(t) ?? threadByName(t.replace(/[x×].*$/, ""));
    if (ts) return ts.d;
  }
  const sizes = [3, 4, 5, 6, 8, 10, 12, 16, 20, 24];
  // largest bolt that passes the hole with at least a fine clearance, at most a coarse one
  const fit = sizes.filter((d) => h.dia >= clearanceHole(d, "close") - 1e-6 && h.dia <= clearanceHole(d, "loose") + 0.6);
  return fit.length ? fit[fit.length - 1] : null;
}

/** Coaxial hole chains (stacked parts); single holes form chains of one. */
export function holeChains(holes: AsmHole[], tol = 0.2): HoleChain[] {
  const used = new Set<number>();
  const chains: HoleChain[] = [];
  holes.forEach((h0, i) => {
    if (used.has(i)) return;
    used.add(i);
    // segments of the axis line through h0 (parameterised along h0.dir from h0.origin)
    const segs: { h: AsmHole; a: number; b: number }[] = [{ h: h0, a: h0.t0, b: h0.t1 }];
    holes.forEach((h, j) => {
      if (used.has(j)) return;
      const c = dot(h.dir, h0.dir);
      if (Math.abs(c) < 0.9995) return;
      const rel = sub(h.origin, h0.origin);
      const along = dot(rel, h0.dir);
      if (Math.hypot(...sub(rel, mul(h0.dir, along))) > tol + 0.05 * Math.min(h.dia, h0.dia)) return;
      const a = along + c * h.t0, b = along + c * h.t1;
      segs.push({ h, a: Math.min(a, b), b: Math.max(a, b) });
      used.add(j);
    });
    segs.sort((x, y) => x.a - y.a);
    // split where the stack has a gap (separate joints on the same axis)
    let group: typeof segs = [];
    const flush = () => {
      if (group.length) chains.push(makeChain(group, h0));
      group = [];
    };
    for (const s of segs) {
      if (group.length && s.a > group[group.length - 1].b + 0.5) flush();
      group.push(s);
    }
    flush();
  });
  return chains;
}

function makeChain(segs: { h: AsmHole; a: number; b: number }[], ref: AsmHole): HoleChain {
  let dir = ref.dir;
  let list = segs;
  // a tapped hole is the far end: enter from the other side
  if (list[0].h.thread && !list[list.length - 1].h.thread) {
    dir = mul(dir, -1);
    list = list.map((s) => ({ h: s.h, a: -s.b, b: -s.a })).reverse();
  }
  const t0 = list[0].a, t1 = list[list.length - 1].b;
  const tappedIdx = list.findIndex((s) => s.h.thread);
  const tapped = tappedIdx > 0;
  const grip = tapped ? list[tappedIdx - 1].b - t0 : t1 - t0;
  const tapLength = tapped ? list[tappedIdx].b - list[tappedIdx].a : 0;
  const noms = list.map((s) => nominalOf(s.h)).filter((x): x is number => !!x);
  const nom = noms.length ? Math.min(...noms) : 0;
  // the counterbore of the first hole hides the head: the head bears at its bottom
  const cb = list[0].h.cbDepth ?? 0;
  return { holes: list.map((s) => s.h), origin: ref.origin, dir, t0: t0 + cb, t1, grip: grip - cb, d: nom, size: nom ? `M${nom}` : "", tapped, tapLength };
}
