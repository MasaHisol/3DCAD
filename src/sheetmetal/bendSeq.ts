// 段階 7 板金の自動処理: bend sequence verification on a press brake.
//
// A part is a set of cross sections; each section is a chain of straight legs joined by
// bends (the profile seen along the bend lines, e.g. a hat channel). For every step of
// an order the section is posed on the die the way an air bend forms it: the current bend
// sits in the V groove with both sides rising symmetrically, bends already made are at
// their final angle, the rest are still flat. The sheet (sampled along its legs) is then
// tested against the punch (taper + body), the ram above the punch and the die block.
// A down bend is made with the part turned over. Legs next to the bend must also span the
// die shoulder (flange length >= 0.7 V). The search for a feasible order walks subsets of
// the bends (the pose depends only on which bends are done), so it is exact for small parts.

import type { Vec2 } from "../core/types";
import { minFlange } from "./bendTables";

export interface Tooling {
  /** Die V opening (mm). */
  v: number;
  /** Die block width and height (mm). */
  dieWidth: number;
  dieHeight: number;
  /** Punch height from tip to ram (mm), body width (mm) and tip taper half angle (deg). */
  punchHeight: number;
  punchWidth: number;
  tipHalfAngle: number;
  /** Ram (upper beam) width (mm). */
  ramWidth: number;
}

export function defaultTooling(t: number, v = Math.max(6, 8 * t)): Tooling {
  return { v, dieWidth: Math.max(30, v * 2.5), dieHeight: 60, punchHeight: 120, punchWidth: 26, tipHalfAngle: 15, ramWidth: 100 };
}

export interface SeqBend {
  id: string;
  label: string;
  /** Deflection angle (deg), + = up (towards the punch with the part as drawn), − = down. */
  angle: number;
  /** Bend line length (mm), for force and segmented tooling notes. */
  length?: number;
}

export interface SeqSection {
  /** Leg lengths, legs.length = bends.length + 1 (flat straight lengths). */
  legs: number[];
  bends: SeqBend[];
}

export interface SeqPart {
  thickness: number;
  sections: SeqSection[];
}

export type Hit = "punch" | "ram" | "die";

export interface StepResult {
  bend: string;
  label: string;
  ok: boolean;
  /** Part turned over for a down bend. */
  flipped: boolean;
  collisions: { with: Hit; leg: number; at: Vec2 }[];
  /** Leg next to the bend shorter than the die needs. */
  shortFlange?: { leg: number; length: number; min: number };
  message: string;
}

export interface SeqResult {
  ok: boolean;
  order: string[];
  steps: StepResult[];
}

const D2R = Math.PI / 180;

function locate(part: SeqPart, id: string): { s: SeqSection; i: number } {
  for (const s of part.sections) {
    const i = s.bends.findIndex((b) => b.id === id);
    if (i >= 0) return { s, i };
  }
  throw new Error(`曲げ ${id} がありません`);
}

/** The section's legs as a polyline (sheet inner surface) posed for bend `i` at fraction `f` of its angle. */
export function posePolyline(s: SeqSection, i: number, done: ReadonlySet<string>, f: number, tool: Tooling): { pts: Vec2[]; flipped: boolean } {
  const cur = s.bends[i];
  const flipped = cur.angle < 0;
  const sg = flipped ? -1 : 1;
  const ang = s.bends.map((b, j) => (j === i ? b.angle * f : done.has(b.id) ? b.angle : 0) * sg * D2R);
  const pts: Vec2[] = [[0, 0]];
  let dir = 0, x = 0, y = 0;
  for (let k = 0; k < s.legs.length; k++) {
    x += Math.cos(dir) * s.legs[k];
    y += Math.sin(dir) * s.legs[k];
    pts.push([x, y]);
    if (k < ang.length) dir += ang[k];
  }
  // vertex i is pts[i + 1]; incoming direction of leg i
  let din = 0;
  for (let k = 0; k < i; k++) din += ang[k];
  const a = ang[i];
  const rot = -a / 2 - din;
  const c = Math.cos(rot), sn = Math.sin(rot);
  const [vx, vy] = pts[i + 1];
  // air bend: the vertex sinks into the groove until the legs rest on the shoulders
  const sink = -(tool.v / 2) * Math.tan(Math.min(Math.abs(a), 170 * D2R) / 2);
  return { pts: pts.map(([px, py]) => [c * (px - vx) - sn * (py - vy), sn * (px - vx) + c * (py - vy) + sink] as Vec2), flipped };
}

function pointInPoly(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Tool outlines in the pose frame for a bend whose vertex is at `tipY` (sheet inner surface) and sheet thickness t. */
export function toolShapes(tool: Tooling, t: number, tipY: number): Record<Hit, Vec2[]> {
  const yt = tipY + t;
  const hw = tool.punchWidth / 2;
  const taper = hw / Math.tan(tool.tipHalfAngle * D2R);
  const top = yt + Math.max(tool.punchHeight, taper + 1);
  const punch: Vec2[] = [[0, yt], [hw, yt + taper], [hw, top], [-hw, top], [-hw, yt + taper]];
  const rw = tool.ramWidth / 2;
  const ram: Vec2[] = [[-rw, top], [rw, top], [rw, top + 2000], [-rw, top + 2000]];
  const dw = tool.dieWidth / 2, hv = tool.v / 2, gd = hv / Math.tan(30 * D2R);
  const die: Vec2[] = [[-dw, 0], [-hv, 0], [0, -gd], [hv, 0], [dw, 0], [dw, -tool.dieHeight], [-dw, -tool.dieHeight]];
  return { punch, ram, die };
}

/** Simulate one bend given the bends already made. */
export function simulateStep(part: SeqPart, id: string, done: ReadonlySet<string>, tool: Tooling): StepResult {
  const { s, i } = locate(part, id);
  const b = s.bends[i];
  const t = part.thickness;
  const collisions: StepResult["collisions"] = [];
  let flipped = false;
  const need = minFlange(tool.v);
  let shortFlange: StepResult["shortFlange"];
  for (const leg of [i, i + 1]) if (s.legs[leg] < need - 1e-9 && !shortFlange) shortFlange = { leg, length: s.legs[leg], min: need };
  for (const f of [0.35, 0.7, 1]) {
    const pose = posePolyline(s, i, done, f, tool);
    flipped = pose.flipped;
    const pts = pose.pts;
    const tipY = pts[i + 1][1];
    const shapes = toolShapes(tool, t, tipY);
    const keep = Math.max(3 * t, 1);
    for (let k = 0; k + 1 < pts.length; k++) {
      const [ax, ay] = pts[k], [bx, by] = pts[k + 1];
      const len = Math.hypot(bx - ax, by - ay);
      const n = Math.max(2, Math.ceil(len / Math.max(0.5, t / 2)));
      for (let q = 0; q <= n; q++) {
        const u = q / n;
        const p: Vec2 = [ax + (bx - ax) * u, ay + (by - ay) * u];
        if (Math.hypot(p[0], p[1] - tipY) < keep) continue;
        // sheet occupies [p, p + t·normal]; test its mid surface
        const nx = -(by - ay) / (len || 1), ny = (bx - ax) / (len || 1);
        const m: Vec2 = [p[0] + (nx * t) / 2, p[1] + (ny * t) / 2];
        for (const w of ["punch", "ram", "die"] as Hit[]) {
          if (collisions.some((c) => c.with === w && c.leg === k)) continue;
          if (pointInPoly(m, shapes[w])) collisions.push({ with: w, leg: k, at: m });
        }
      }
    }
    if (collisions.length) break;
  }
  const ok = !collisions.length && !shortFlange;
  const names: Record<Hit, string> = { punch: "パンチ", ram: "ラム (上型ホルダ)", die: "ダイ" };
  const message = ok
    ? `${b.label}: 曲げ可能${flipped ? " (裏返し)" : ""}`
    : shortFlange
      ? `${b.label}: フランジ ${shortFlange.length.toFixed(1)} mm がダイの肩に掛かりません (最小 ${shortFlange.min.toFixed(1)} mm、V = ${tool.v} mm)`
      : `${b.label}: 曲げ済みのフランジ (区間 ${collisions[0].leg + 1}) が${names[collisions[0].with]}と干渉します`;
  return { bend: id, label: b.label, ok, flipped, collisions, shortFlange, message };
}

/** Simulate a full order (every bend once). */
export function verifyOrder(part: SeqPart, order: string[], tool: Tooling): SeqResult {
  const done = new Set<string>();
  const steps: StepResult[] = [];
  for (const id of order) {
    steps.push(simulateStep(part, id, done, tool));
    done.add(id);
  }
  return { ok: steps.every((s) => s.ok), order, steps };
}

export function allBends(part: SeqPart): SeqBend[] {
  return part.sections.flatMap((s) => s.bends);
}

/**
 * A feasible order, or null. Depth-first over the done-sets with memo of dead ends;
 * candidates are tried outer bends first (nearest a free end of their section), then by
 * fewer turn-overs, so the result is also a sensible shop order.
 */
export function suggestOrder(part: SeqPart, tool: Tooling, limit = 200000): string[] | null {
  const bends = allBends(part);
  if (bends.length > 16) return null;
  const rank = new Map<string, number>();
  for (const s of part.sections) s.bends.forEach((b, i) => rank.set(b.id, Math.min(i, s.bends.length - 1 - i)));
  const cands = [...bends].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  const dead = new Set<string>();
  let budget = limit;
  const order: string[] = [];
  const done = new Set<string>();
  const key = () => [...done].sort().join("|");
  let lastFlip: boolean | undefined;
  const dfs = (): boolean => {
    if (order.length === bends.length) return true;
    if (dead.has(key()) || budget-- <= 0) return false;
    const opts = cands.filter((b) => !done.has(b.id));
    opts.sort((a, b) => Number((a.angle < 0) !== lastFlip) - Number((b.angle < 0) !== lastFlip));
    for (const b of opts) {
      if (!simulateStep(part, b.id, done, tool).ok) continue;
      done.add(b.id);
      order.push(b.id);
      const prev = lastFlip;
      lastFlip = b.angle < 0;
      if (dfs()) return true;
      lastFlip = prev;
      order.pop();
      done.delete(b.id);
    }
    dead.add(key());
    return false;
  };
  return dfs() ? order : null;
}

/** SVG of a step pose (sheet, punch, die) for the dialog. */
export function stepSvg(part: SeqPart, id: string, done: ReadonlySet<string>, tool: Tooling, size = 220): string {
  const { s, i } = locate(part, id);
  const { pts } = posePolyline(s, i, done, 1, tool);
  const sh = toolShapes(tool, part.thickness, pts[i + 1][1]);
  const r = simulateStep(part, id, done, tool);
  const span = Math.max(80, ...pts.map((p) => Math.abs(p[0])), ...pts.map((p) => Math.abs(p[1]))) * 1.15;
  const sc = size / (2 * span);
  const P = (p: Vec2) => `${((p[0] + span) * sc).toFixed(1)},${((span - p[1] - span * 0.3) * sc).toFixed(1)}`;
  const poly = (ps: Vec2[], fill: string) => `<polygon points="${ps.map(P).join(" ")}" fill="${fill}" stroke="#555" stroke-width="0.6"/>`;
  const hits = r.collisions.map((c) => `<circle cx="${P(c.at).split(",")[0]}" cy="${P(c.at).split(",")[1]}" r="4" fill="none" stroke="#e33" stroke-width="1.5"/>`).join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" data-ok="${r.ok}">` +
    poly(sh.ram, "#d7dbe3") + poly(sh.punch, "#b8c4d8") + poly(sh.die, "#c9c2b5") +
    `<polyline points="${pts.map(P).join(" ")}" fill="none" stroke="${r.ok ? "#1b6ad0" : "#e33"}" stroke-width="${Math.max(1.5, part.thickness * sc)}"/>` +
    hits +
    `</svg>`
  );
}
