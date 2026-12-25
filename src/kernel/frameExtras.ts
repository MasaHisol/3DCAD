// Weldment extras of the frame generator (段階 6 溶接構造): member frames,
// butt-joint lengths, end cap plates on free ends and gusset plates at corners.
import * as R from "replicad";
import type { Vec3 } from "../core/types";
import { buttDelta, frameJoints, gussetCorners, GUSSET_T } from "../library/steel";

type Shape = R.Shape3D;
type M = { a: Vec3; b: Vec3; up: Vec3 };

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** Member axis `w` and section x axis (rotated by `rotDeg` about the axis). */
export function memberFrame(m: M, rotDeg: number): { w: Vec3; x: Vec3 } {
  const w = norm(sub(m.b, m.a));
  let up = m.up;
  if (Math.abs(dot(up, w)) > 0.99) up = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const y0 = norm(sub(up, scale(w, dot(up, w))));
  const x0 = cross(y0, w);
  const r = (rotDeg * Math.PI) / 180;
  return { w, x: add(scale(x0, Math.cos(r)), scale(y0, Math.sin(r))) };
}

/** Per member, per end: extension (+) or set-back (−) of a butt joint. */
export function buttExtensions(members: M[], half: number): [number, number][] {
  return buttDelta(members, half);
}

/** End caps (outline plates `cap` thick beyond free ends) and gussets (`gusset` legs, 6 mm thick). */
export function frameAddOns(members: M[], outer: () => R.Drawing, rotDeg: number, half: number, cap: number, gusset: number, ext: [number, number][] | null): Shape[] {
  const out: Shape[] = [];
  if (cap > 0) {
    const joints = frameJoints(members);
    members.forEach((m, i) => {
      const { w, x } = memberFrame(m, rotDeg);
      for (const end of [0, 1] as const) {
        if (joints[i].some((j) => j.end === end)) continue;
        const e = ext ? ext[i][end] : 0;
        const P = end ? add(m.b, scale(w, e)) : sub(m.a, scale(w, e));
        const dir = end ? w : scale(w, -1);
        const xd = end ? x : scale(x, -1);
        out.push(outer().sketchOnPlane(new R.Plane(P, xd, dir)).extrude(cap) as Shape);
      }
    });
  }
  if (gusset > 0)
    for (const c of gussetCorners(members)) {
      const m = members[c.i], n = members[c.j];
      const P = c.end ? m.b : m.a;
      const d1 = norm(sub(c.end ? m.a : m.b, P)), d2 = norm(sub(c.jEnd ? n.a : n.b, P));
      const pn = norm(cross(d1, d2));
      const L = half + gusset;
      // triangle in the plane of the two members, centred on it
      const xd = d1, yd = cross(pn, d1);
      const q = (v: Vec3): [number, number] => [dot(v, xd), dot(v, yd)];
      const tri = R.draw([0, 0]).lineTo(q(scale(d1, L))).lineTo(q(scale(d2, L))).close();
      out.push(tri.sketchOnPlane(new R.Plane(sub(P, scale(pn, GUSSET_T / 2)), xd, pn)).extrude(GUSSET_T) as Shape);
    }
  return out;
}
