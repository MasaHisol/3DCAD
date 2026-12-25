// Plastic part features (段階 6 専用フィーチャ: 樹脂部品): screw boss, snap hook
// (cantilever with a retention hook) and lip / groove on a parting rim face.
// Each returns the tool solids; the geometry engine joins / cuts them.
import * as R from "replicad";
import type { PlaneDef, Vec2, Vec3 } from "../core/types";

type Shape = R.Shape3D;

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a: Vec3): Vec3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

export interface PlasticTools {
  join?: Shape;
  cut?: Shape;
}

function at(plane: PlaneDef, p: Vec2): Vec3 {
  const n = norm(plane.normal), x = norm(plane.xDir), y = cross(n, x);
  return add(plane.origin, add(scale(x, p[0]), scale(y, p[1])));
}

/** Screw boss: outer Ø `od`, pilot hole Ø `id`, height `h` (from the plane along its normal), hole depth `depth`. */
export function bossTools(plane: PlaneDef, pos: Vec2, od: number, id: number, h: number, depth: number): PlasticTools {
  if (!(od > 0 && h > 0)) throw new Error("ボスの外径と高さは正の値にしてください");
  if (id >= od) throw new Error("下穴径は外径より小さくしてください");
  const n = norm(plane.normal);
  const o = at(plane, pos);
  const join = R.makeCylinder(od / 2, h, o, n) as unknown as Shape;
  if (!(id > 0)) return { join };
  const d = Math.min(Math.max(depth, 0) || h, h * 4);
  const cut = R.makeCylinder(id / 2, d, add(o, scale(n, h - d)), n) as unknown as Shape;
  return { join, cut };
}

/**
 * Snap hook: a cantilever of thickness `t` and width `w` rising `len` from the plane; at its tip a
 * hook overhanging `depth` with a retention face and a lead-in ramp of length `hookLen`.
 * `angle` turns the hook direction in the plane (0 = sketch X).
 */
export function snapTools(plane: PlaneDef, pos: Vec2, angle: number, len: number, t: number, w: number, depth: number, hookLen: number): PlasticTools {
  if (![len, t, w, depth, hookLen].every((v) => v > 0)) throw new Error("スナップフィットの寸法は正の値にしてください");
  if (hookLen >= len) throw new Error("フックの長さは腕の長さより短くしてください");
  const n = norm(plane.normal), x = norm(plane.xDir), y = cross(n, x);
  const a = (angle * Math.PI) / 180;
  const u = add(scale(x, Math.cos(a)), scale(y, Math.sin(a)));
  const pn = cross(u, n); // plane normal of the profile: its y axis is the sketch normal
  const origin = add(at(plane, pos), scale(pn, -w / 2));
  const profile = R.draw([0, 0])
    .lineTo([t, 0])
    .lineTo([t, len - hookLen])
    .lineTo([t + depth, len - hookLen])
    .lineTo([t, len])
    .lineTo([0, len])
    .close();
  const join = profile.sketchOnPlane(new R.Plane(origin, u, pn)).extrude(w) as unknown as Shape;
  return { join };
}

/**
 * Lip (raised outer band of width `w`, height `h` on a planar rim face) or groove (the same band
 * cut `h` deep, so a mating part's lip nests in it).
 */
export function lipTools(face: R.Face, w: number, h: number, groove: boolean): PlasticTools {
  if (String(face.geomType) !== "PLANE") throw new Error("リップ / 溝には平面 (合わせ面) を選択してください");
  if (!(w > 0 && h > 0)) throw new Error("幅と高さは正の値にしてください");
  const nr = face.normalAt(face.center);
  const n: Vec3 = [nr.x, nr.y, nr.z];
  const dir = groove ? scale(n, -h) : scale(n, h);
  const c = face.center;
  const plane = new R.Plane([c.x, c.y, c.z], undefined, n);
  const rimFace = face.clone();
  const outer = R.makeFace(face.clone().outerWire());
  const prism = R.basicFaceExtrusion(outer, new R.Vector(dir)) as unknown as Shape;
  // band = walls of the outline prism, `w` thick inwards (top and bottom faces removed)
  const band = prism.shell(w, (f) => f.parallelTo(plane)) as Shape;
  const rim = R.basicFaceExtrusion(rimFace, new R.Vector(dir)) as unknown as Shape;
  const tool = band.intersect(rim) as Shape;
  return groove ? { cut: tool } : { join: tool };
}

/** Tools of a resolved plastic feature (`face`: the picked rim face for lip / groove). */
export function plasticTools(f: { kind: "boss" | "snap" | "lip" | "groove"; plane?: PlaneDef; pos: Vec2; a: number; b: number; c: number; d: number; e: number; angle: number }, face?: R.Face): PlasticTools {
  if (f.kind === "lip" || f.kind === "groove") {
    if (!face) throw new Error("合わせ面 (平面) を選択してください");
    return lipTools(face, f.a, f.b, f.kind === "groove");
  }
  if (!f.plane) throw new Error("スケッチを選択してください");
  if (f.kind === "boss") return bossTools(f.plane, f.pos, f.a, f.b, f.c, f.d);
  return snapTools(f.plane, f.pos, f.angle, f.a, f.b, f.c, f.d, f.e);
}
