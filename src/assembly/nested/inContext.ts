// Design in the assembly context (アセンブリ上の設計, stage 5): a new part whose
// sketch is the projected outline of a face of another component (or an
// offset of it). The link is associative: after the referenced part is
// rebuilt or moved, syncContext() re-resolves the face through its topology
// name (core/naming, docs/topo-naming.md) and rewrites the sketch, and the
// incremental rebuild (content hash per part) rebuilds only the linked part.
import * as THREE from "three";
import { newDocument } from "../../core/document";
import { resolveNamed, type RefCandidate } from "../../core/naming";
import type { FaceRef, PartDocument, PlaneDef, SkEntity, SketchFeature, Vec3 } from "../../core/types";
import type { BodyMesh } from "../../kernel/protocol";
import type { AsmPart, AssemblyDocument } from "../types";

export interface InContextLink {
  /** Component whose face is referenced. */
  comp: string;
  face: FaceRef;
  /** Sketch of this part that holds the projected outline. */
  sketch: string;
  /** Outline offset (mm, + = outward). */
  offset?: number;
  /** Set when the reference cannot be resolved any more (shown in the browser). */
  broken?: boolean;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Face of the bodies a reference points at (topology name first, geometry as fallback). */
export function resolveFace(bodies: BodyMesh[], ref: FaceRef): { body: number; index: number; name?: string } | null {
  const cands: RefCandidate[] = [];
  bodies.forEach((b, bi) => b.faces.forEach((f, index) => cands.push({ body: bi, index, name: b.faceNames?.[index], score: dist(f.center, ref.center) + (1 - dot(f.normal, ref.normal)) * 50 + (f.type === "PLANE" ? 0 : 1e6) })));
  const res = resolveNamed("face", ref.name, cands, 1e5);
  return "broken" in res ? null : res.ok;
}

/**
 * Outline of a planar face as 2D loops in its own plane frame: edges lying in
 * the face plane (lines as segments, full circles as circles, other curves as
 * polylines). The kernel tessellation's edge polylines are used directly.
 */
export function faceOutline(body: BodyMesh, index: number): { plane: PlaneDef; segs: [number, number][][]; circles: { c: [number, number]; r: number }[] } | null {
  const f = body.faces[index];
  if (!f || f.type !== "PLANE") return null;
  const n = f.normal;
  const plane: PlaneDef = f.plane ?? { origin: f.center, xDir: Math.abs(n[2]) < 0.9 ? (cross([0, 0, 1], n) as Vec3) : (cross(n, [0, 1, 0]) as Vec3), normal: n };
  const x = plane.xDir;
  const y = cross(n, x);
  const to2 = (p: Vec3): [number, number] => {
    const d = sub(p, plane.origin);
    return [r6(dot(d, x)), r6(dot(d, y))];
  };
  const segs: [number, number][][] = [];
  const circles: { c: [number, number]; r: number }[] = [];
  const onPlane = (p: Vec3) => Math.abs(dot(sub(p, f.center), n)) < 1e-4;
  body.edges.forEach((e, ei) => {
    const s = body.edgeRanges[ei * 2], c = body.edgeRanges[ei * 2 + 1];
    const pts: Vec3[] = [];
    for (let k = 0; k < c; k++) pts.push([body.edgePositions[(s + k) * 3], body.edgePositions[(s + k) * 3 + 1], body.edgePositions[(s + k) * 3 + 2]]);
    if (!pts.length || !pts.every(onPlane)) return;
    if (e.type === "CIRCLE" && e.axis && dist(e.a, e.b) < 1e-6) circles.push({ c: to2(e.axis.origin), r: r6(e.axis.radius) });
    else if (e.type === "LINE") segs.push([to2(e.a), to2(e.b)]);
    else segs.push(pts.map(to2));
  });
  return segs.length || circles.length ? { plane, segs, circles } : null;
}

/** Offsets a closed outline of straight segments about its centroid (simple, convex-friendly). */
function offsetPts(segs: [number, number][][], circles: { c: [number, number]; r: number }[], d: number) {
  if (!d) return { segs, circles };
  const all = segs.flat();
  const cx = all.reduce((s, p) => s + p[0], 0) / (all.length || 1), cy = all.reduce((s, p) => s + p[1], 0) / (all.length || 1);
  // move each straight edge outward along its normal (away from the centroid); corners re-meet for rectangles
  const lines = segs.map((s) => {
    const [a, b] = [s[0], s[s.length - 1]];
    let nx = b[1] - a[1], ny = -(b[0] - a[0]);
    const l = Math.hypot(nx, ny) || 1;
    nx /= l;
    ny /= l;
    if ((a[0] - cx) * nx + (a[1] - cy) * ny < 0) (nx = -nx), (ny = -ny);
    return s.map((p) => [r6(p[0] + nx * d), r6(p[1] + ny * d)] as [number, number]);
  });
  // extend / trim neighbours so the moved edges meet again (line-line intersection at shared corners)
  const key = (p: [number, number]) => `${p[0]},${p[1]}`;
  const corners = new Map<string, number[]>();
  segs.forEach((s, i) => [s[0], s[s.length - 1]].forEach((p) => corners.set(key(p), [...(corners.get(key(p)) ?? []), i])));
  const meet = (i: number, j: number): [number, number] | null => {
    const [a, b] = [lines[i][0], lines[i][lines[i].length - 1]], [c, e] = [lines[j][0], lines[j][lines[j].length - 1]];
    const d1 = [b[0] - a[0], b[1] - a[1]], d2 = [e[0] - c[0], e[1] - c[1]];
    const den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < 1e-12) return null;
    const t = ((c[0] - a[0]) * d2[1] - (c[1] - a[1]) * d2[0]) / den;
    return [r6(a[0] + d1[0] * t), r6(a[1] + d1[1] * t)];
  };
  segs.forEach((s, i) => {
    [0, s.length - 1].forEach((k) => {
      const others = (corners.get(key(s[k])) ?? []).filter((j) => j !== i);
      if (others.length !== 1 || s.length !== 2 || segs[others[0]].length !== 2) return;
      const p = meet(i, others[0]);
      if (p) lines[i][k] = p;
    });
  });
  return { segs: lines, circles: circles.map((c) => ({ c: c.c, r: r6(Math.max(0.01, c.r - d)) })) };
}

/** Sketch entities (fixed points shared between touching segments) of an outline. */
export function outlineEntities(segs: [number, number][][], circles: { c: [number, number]; r: number }[]): SkEntity[] {
  const out: SkEntity[] = [];
  const pts = new Map<string, string>();
  const pt = (p: [number, number]) => {
    const k = `${p[0]},${p[1]}`;
    let id = pts.get(k);
    if (!id) {
      id = `xp${pts.size}`;
      pts.set(k, id);
      out.push({ id, type: "point", x: p[0], y: p[1], fixed: true });
    }
    return id;
  };
  let n = 0;
  for (const s of segs) for (let i = 0; i + 1 < s.length; i++) {
    const a = pt(s[i]), b = pt(s[i + 1]);
    if (a !== b) out.push({ id: `xl${n++}`, type: "line", p1: a, p2: b });
  }
  circles.forEach((c, i) => out.push({ id: `xc${i}`, type: "circle", c: pt(c.c), r: c.r }));
  return out;
}

const mapPlane = (p: PlaneDef, m: THREE.Matrix4): PlaneDef => {
  const o = new THREE.Vector3(...p.origin).applyMatrix4(m);
  const x = new THREE.Vector3(...p.xDir).transformDirection(m);
  const n = new THREE.Vector3(...p.normal).transformDirection(m);
  return { origin: [r6(o.x), r6(o.y), r6(o.z)], xDir: [r6(x.x), r6(x.y), r6(x.z)], normal: [r6(n.x), r6(n.y), r6(n.z)] };
};

/** Sketch plane + entities of a link, in the local frame of the component `ownerMatrix`. */
export function linkedSketch(link: InContextLink, refBodies: BodyMesh[], refMatrix: number[], ownerMatrix: number[]): { plane: PlaneDef; entities: SkEntity[]; name?: string } | null {
  const hit = resolveFace(refBodies, link.face);
  if (!hit) return null;
  const o = faceOutline(refBodies[hit.body], hit.index);
  if (!o) return null;
  const { segs, circles } = offsetPts(o.segs, o.circles, link.offset ?? 0);
  const m = new THREE.Matrix4().fromArray(ownerMatrix).invert().multiply(new THREE.Matrix4().fromArray(refMatrix));
  return { plane: mapPlane(o.plane, m), entities: outlineEntities(segs, circles), name: hit.name };
}

/** New part document: sketch with the projected face + an extrusion (`depth` parameter). */
export function inContextPart(name: string, plane: PlaneDef, entities: SkEntity[], depth = 10): PartDocument {
  const doc = newDocument(name);
  doc.params.push({ name: "t", expr: String(depth), unit: "mm", kind: "user" } as PartDocument["params"][number]);
  const sk: SketchFeature = { id: "ctx-sketch", type: "sketch", name: "スケッチ1 (参照)", plane, planeLabel: "参照面", entities, constraints: [], dimensions: [] };
  doc.features.push(sk, { id: "ctx-extrude", type: "extrude", name: "押し出し1", sketch: sk.id, profiles: [0], op: "new", extent: "distance", distance: "t", flip: false });
  doc.endOfPart = doc.features.length;
  return doc;
}

/**
 * Re-resolves every in-context link and rewrites the linked sketches that
 * changed. Returns the changed part ids (to rebuild) or an empty list.
 */
export function syncContext(doc: AssemblyDocument, bodiesOf: (partId: string) => BodyMesh[] | undefined): { parts: AsmPart[]; changed: string[] } {
  const changed: string[] = [];
  const parts = doc.parts.map((p) => {
    const link = p.context;
    if (!link || !p.doc) return p;
    const ref = doc.components.find((c) => c.id === link.comp);
    const owner = doc.components.find((c) => c.partId === p.id);
    const bodies = ref && bodiesOf(ref.partId);
    if (!ref || !owner || !bodies?.length) return p;
    const s = linkedSketch(link, bodies, ref.matrix, owner.matrix);
    const sk = p.doc.features.find((f) => f.id === link.sketch) as SketchFeature | undefined;
    if (!sk) return p;
    if (!s) {
      if (link.broken) return p;
      changed.push(p.id);
      return { ...p, context: { ...link, broken: true } };
    }
    const nameChanged = s.name && link.face.name !== s.name;
    if (!link.broken && !nameChanged && JSON.stringify([sk.plane, sk.entities]) === JSON.stringify([s.plane, s.entities])) return p;
    changed.push(p.id);
    const d = structuredClone(p.doc);
    const nsk = d.features.find((f) => f.id === link.sketch) as SketchFeature;
    nsk.plane = s.plane;
    nsk.entities = s.entities;
    // the outline was replaced: let the extrusion re-pick its region from the index
    for (const f of d.features) if ((f as { sketch?: string }).sketch === nsk.id && "profilePts" in f) delete (f as { profilePts?: unknown }).profilePts;
    const { broken: _b, ...rest } = link;
    void _b;
    return { ...p, doc: d, context: { ...rest, ...(s.name ? { face: { ...link.face, name: s.name } } : {}) } };
  });
  return { parts, changed };
}
