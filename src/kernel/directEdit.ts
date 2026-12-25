// Direct editing (段階 6 ダイレクト編集): face based edits recorded as features,
// so they rebuild with the tree and also work on imported bodies without history.
//
// - delete face / hole / fillet: OCCT BRepAlgoAPI_Defeaturing (neighbouring faces
//   extend and heal the gap). The main kernel build does not expose it, so the body
//   crosses to the extended kernel (src/kernel/ext.ts) as BRep text.
// - offset face: planar faces are pushed / pulled along their normal (prism + fuse / cut).
// - move face: parallel planar faces moved along their normal are an offset; any other face
//   set (a boss, a pocket, a hole) is cut out by defeaturing, transformed and put back.
import * as R from "replicad";
import type { Vec3 } from "../core/types";
import type { DirectEditMode } from "./protocol";
import { extKernel } from "./ext";
import { fromBrep, toBrep } from "./exchange";

type Shape = R.Shape3D;

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const tup = (p: R.Point | { x: number; y: number; z: number }): Vec3 => {
  if (Array.isArray(p)) return [p[0], p[1], p[2] ?? 0];
  const v = p as { x: number; y: number; z: number };
  return [v.x, v.y, v.z];
};

interface Axis {
  origin: Vec3;
  dir: Vec3;
  radius: number;
}

function faceAxis(f: R.Face): Axis | null {
  const t = String(f.geomType);
  if (t !== "CYLINDRE" && t !== "CONE") return null;
  try {
    type Ax = { Location(): { X(): number; Y(): number; Z(): number }; Direction(): { X(): number; Y(): number; Z(): number } };
    const ad = (f as unknown as { _geomAdaptor(): { Cylinder(): { Axis(): Ax; Radius(): number }; Cone(): { Axis(): Ax; RefRadius(): number } } })._geomAdaptor();
    const g = t === "CYLINDRE" ? ad.Cylinder() : ad.Cone();
    const ax = g.Axis();
    const o = ax.Location(), d = ax.Direction();
    const radius = t === "CYLINDRE" ? (g as { Radius(): number }).Radius() : (g as { RefRadius(): number }).RefRadius();
    return { origin: [o.X(), o.Y(), o.Z()], dir: [d.X(), d.Y(), d.Z()], radius };
  } catch {
    return null;
  }
}

function coaxial(a: Axis, b: Axis, tol: number): boolean {
  if (Math.abs(Math.abs(dot(a.dir, b.dir)) - 1) > 1e-6) return false;
  const v = sub(b.origin, a.origin);
  const along = dot(v, a.dir);
  return len(sub(v, [a.dir[0] * along, a.dir[1] * along, a.dir[2] * along])) < tol;
}

/** Face adjacency of a body (faces sharing an edge). */
function adjacency(body: Shape): { faces: R.Face[]; edges: R.Edge[][]; nbr: Set<number>[] } {
  const faces = body.faces;
  const edges = faces.map((f) => f.edges);
  const nbr = faces.map(() => new Set<number>());
  for (let i = 0; i < faces.length; i++)
    for (let j = i + 1; j < faces.length; j++)
      if (edges[i].some((e) => edges[j].some((g) => e.isSame(g)))) {
        nbr[i].add(j);
        nbr[j].add(i);
      }
  return { faces, edges, nbr };
}

function indexOf(faces: R.Face[], f: R.Face): number {
  return faces.findIndex((g) => g.isSame(f));
}

/**
 * The faces of the hole(s) a picked wall belongs to: coaxial cylinders / cones (counterbore,
 * countersink, drill point) and the faces closed off by them (blind bottom, counterbore step).
 */
export function holeFaces(body: Shape, seeds: R.Face[]): R.Face[] {
  const { faces, edges, nbr } = adjacency(body);
  const set = new Set(seeds.map((s) => indexOf(faces, s)).filter((i) => i >= 0));
  const axes = [...set].map((i) => faceAxis(faces[i])).filter((a): a is Axis => !!a);
  if (!axes.length) throw new Error("穴の円筒面 (または円錐面) を選択してください");
  const tol = 1e-4 * (1 + Math.max(...axes.map((a) => a.radius)));
  for (let grow = true; grow; ) {
    grow = false;
    for (const i of [...set])
      for (const j of nbr[i]) {
        if (set.has(j)) continue;
        const ax = faceAxis(faces[j]);
        const isHoleWall = !!ax && axes.some((a) => coaxial(a, ax, tol));
        // a face all of whose edges border the hole (blind bottom, counterbore step)
        const closed = edges[j].every((e) => [...set].some((k) => edges[k].some((g) => g.isSame(e))));
        if (isHoleWall || closed) {
          set.add(j);
          if (ax) axes.push(ax);
          grow = true;
        }
      }
  }
  return [...set].map((i) => faces[i]);
}

/** The blend faces of a fillet chain: same-radius cylinders, and corner tori / spheres. */
export function filletFaces(body: Shape, seeds: R.Face[]): R.Face[] {
  const { faces, nbr } = adjacency(body);
  const set = new Set(seeds.map((s) => indexOf(faces, s)).filter((i) => i >= 0));
  const radii = [...set].map((i) => faceAxis(faces[i])?.radius).filter((r): r is number => r !== undefined);
  for (let grow = true; grow; ) {
    grow = false;
    for (const i of [...set])
      for (const j of nbr[i]) {
        if (set.has(j)) continue;
        const t = String(faces[j].geomType);
        const r = t === "CYLINDRE" ? faceAxis(faces[j])?.radius : undefined;
        const ok = (t === "TORUS" || t === "SPHERE") || (r !== undefined && radii.some((q) => Math.abs(q - r) < 1e-6 * (1 + q)));
        if (ok) {
          set.add(j);
          if (r !== undefined) radii.push(r);
          grow = true;
        }
      }
  }
  return [...set].map((i) => faces[i]);
}

function centroid(f: R.Face): { c: Vec3; area: number } {
  const p = R.measureShapeSurfaceProperties(f);
  return { c: tup(p.centerOfMass as unknown as R.Point), area: p.area };
}

/** Removes faces from a solid; the neighbouring faces extend and close the gap. */
export async function removeFaces(body: Shape, remove: R.Face[]): Promise<Shape> {
  if (!remove.length) throw new Error("削除する面を選択してください");
  const X = await extKernel();
  if (!X) throw new Error("面の削除には拡張カーネルが必要です (読み込みに失敗しました)");
  const O = X.oc;
  const targets = remove.map(centroid);
  const sh = X.readBrep(toBrep(body));
  const all: { f: ReturnType<typeof X.readBrep>; c: Vec3; area: number }[] = [];
  const ex = new O.TopExp_Explorer_2(sh, O.TopAbs_ShapeEnum.TopAbs_FACE as never, O.TopAbs_ShapeEnum.TopAbs_SHAPE as never);
  for (; ex.More(); ex.Next()) {
    const f = ex.Current();
    const gp = new O.GProp_GProps_1();
    O.BRepGProp.SurfaceProperties_1(f, gp, false, false);
    const c = gp.CentreOfMass();
    all.push({ f, c: [c.X(), c.Y(), c.Z()], area: gp.Mass() });
    gp.delete();
  }
  ex.delete();
  const algo = new O.BRepAlgoAPI_Defeaturing();
  algo.SetShape(sh);
  algo.SetRunParallel(false);
  for (const t of targets) {
    let best = -1, bd = Infinity;
    all.forEach((a, i) => {
      const d = len(sub(a.c, t.c)) + Math.abs(a.area - t.area) / (1 + t.area);
      if (d < bd) (bd = d), (best = i);
    });
    if (best < 0) throw new Error("削除する面が見つかりません");
    algo.AddFaceToRemove(all[best].f);
  }
  algo.Build(new O.Message_ProgressRange_1());
  if (!algo.IsDone() || algo.HasErrors()) {
    algo.delete();
    throw new Error("面を削除できません (周囲の面を延長して閉じられません)");
  }
  const text = X.writeBrep(algo.Shape());
  algo.delete();
  const out = fromBrep(text) as Shape;
  const solids = out.solids ?? [];
  if (!solids.length) throw new Error("面の削除後にソリッドが残りません");
  return solids.length === 1 ? (solids[0] as Shape) : out;
}

function planeNormal(f: R.Face): Vec3 {
  return tup(f.normalAt(f.center));
}

/** Offsets planar faces along their outward normal (positive = add material). */
export function offsetPlanarFaces(body: Shape, faces: R.Face[], d: number): Shape {
  if (!faces.length) throw new Error("オフセットする面を選択してください");
  if (Math.abs(d) < 1e-9) return body;
  let out = body;
  for (const f of faces) {
    if (String(f.geomType) !== "PLANE") throw new Error("面のオフセットは平面にのみ使用できます (曲面は面の移動を使用してください)");
    const n = planeNormal(f);
    const tool = R.basicFaceExtrusion(f, new R.Vector([n[0] * d, n[1] * d, n[2] * d])) as unknown as Shape;
    out = (d > 0 ? out.fuse(tool) : out.cut(tool)) as Shape;
  }
  return out;
}

export interface FaceMove {
  translate: Vec3;
  /** Rotation (deg) about `axis` through the centre of the face set. */
  angle: number;
  axis: Vec3;
}

/** Moves a face set (translate / rotate); neighbouring faces extend to follow. */
export async function moveFaces(body: Shape, faces: R.Face[], mv: FaceMove): Promise<Shape> {
  if (!faces.length) throw new Error("移動する面を選択してください");
  const planar = faces.every((f) => String(f.geomType) === "PLANE");
  if (planar && Math.abs(mv.angle) < 1e-9) {
    const n0 = planeNormal(faces[0]);
    const along = dot(mv.translate, n0);
    const parallel = faces.every((f) => Math.abs(dot(planeNormal(f), n0) - 1) < 1e-6);
    if (parallel && len(sub(mv.translate, [n0[0] * along, n0[1] * along, n0[2] * along])) < 1e-6) return offsetPlanarFaces(body, faces, along);
  }
  // transplant: remove the face set, take the difference as the feature volume, move it back in
  const healed = await removeFaces(body.clone(), faces);
  const centre = faces.map((f) => centroid(f).c).reduce((s, c) => [s[0] + c[0] / faces.length, s[1] + c[1] / faces.length, s[2] + c[2] / faces.length], [0, 0, 0] as Vec3);
  const place = (s: Shape): Shape => {
    let r = s;
    if (Math.abs(mv.angle) > 1e-9) r = r.rotate(mv.angle, centre, mv.axis) as Shape;
    if (len(mv.translate) > 1e-12) r = r.translate(mv.translate) as Shape;
    return r;
  };
  const vol = (s: Shape) => {
    try {
      return R.measureShapeVolumeProperties(s).volume;
    } catch {
      return 0;
    }
  };
  const boss = healed.clone().cut(body.clone()) as Shape; // material the face set had cut away (pocket, hole)
  if (vol(boss) > 1e-9) return healed.cut(place(boss)) as Shape;
  const prot = body.clone().cut(healed.clone()) as Shape; // material the face set added (boss, rib)
  if (vol(prot) > 1e-9) return healed.fuse(place(prot)) as Shape;
  throw new Error("移動する面の組から形状を取り出せません");
}

/** Picked faces → faces to act on, per mode. */
export function directFaces(mode: DirectEditMode, body: Shape, picked: R.Face[]): R.Face[] {
  if (mode === "deleteHole") return holeFaces(body, picked);
  if (mode === "deleteFillet") return filletFaces(body, picked);
  return picked;
}

/** Applies a direct edit to one body. */
export async function directEdit(body: Shape, picked: R.Face[], f: { mode: DirectEditMode; distance: number; move: FaceMove }): Promise<Shape> {
  const faces = directFaces(f.mode, body, picked);
  switch (f.mode) {
    case "offsetFace":
      return offsetPlanarFaces(body, faces, f.distance);
    case "moveFace":
      return moveFaces(body, faces, f.move);
    default:
      return removeFaces(body, faces);
  }
}
