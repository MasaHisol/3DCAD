// 2D -> 3D link (stage 4): which 3D edges / faces a drawing item stands for.
// Dimensions resolve their references through the persistent topology names
// (toporef.ts / core/naming.ts); references drawn before naming are matched by
// projecting the current edges. Views stand for the whole model, seen along
// their direction.

import type { Vec3 } from "../../core/types";
import { resolveNamed, type RefCandidate } from "../../core/naming";
import type { BodyMesh } from "../../kernel/protocol";
import { attachTopo } from "../toporef";
import { viewSpec } from "../geom";
import type { DView, GRef, Sheet } from "../types";

export interface EntityRef {
  body: number;
  index: number;
}

export interface LinkTargets {
  edges: EntityRef[];
  faces: EntityRef[];
  /** Camera frame for the preview (the drawing view's direction). */
  frame: { dir: Vec3; xAxis: Vec3 } | null;
  /** Japanese description for the preview header. */
  label: string;
  /** Drawing items that could not be linked (no 3D reference). */
  unresolved: number;
}

const key = (r: EntityRef) => `${r.body}:${r.index}`;

/** Edge a (topology-attached) reference names on the current geometry. */
export function edgeOfRef(r: GRef, bodies: BodyMesh[], view: DView, parent?: DView): EntityRef | null {
  const ref = r.topo ? r : attachTopo(r, bodies, viewSpec(view, parent));
  if (!ref?.topo) return null;
  const cands: RefCandidate[] = [];
  bodies.forEach((b, bi) => b.edges.forEach((_e, index) => cands.push({ body: bi, index, name: b.edgeNames?.[index], score: ref.topo!.body === bi ? 0 : 1 })));
  const res = resolveNamed("edge", ref.topo.name, cands, 1e8);
  if ("broken" in res || res.ok.method === "geometry") return null;
  return { body: res.ok.body, index: res.ok.index };
}

/** Faces bounded by an edge: faces whose mesh has vertices on the edge's ends and middle. */
export function facesOfEdge(bodies: BodyMesh[], e: EntityRef): EntityRef[] {
  const b = bodies[e.body];
  const info = b?.edges[e.index];
  if (!info) return [];
  const size = Math.hypot(b.bbox[1][0] - b.bbox[0][0], b.bbox[1][1] - b.bbox[0][1], b.bbox[1][2] - b.bbox[0][2]) || 1;
  const tol = size * 1e-5;
  // probes: polyline vertices of the edge (the face meshes share them)
  const start = b.edgeRanges[2 * e.index], count = b.edgeRanges[2 * e.index + 1];
  const pts: Vec3[] = [];
  for (const k of [0, count >> 1, count - 1]) {
    const i = (start + Math.max(0, k)) * 3;
    if (i + 2 < b.edgePositions.length) pts.push([b.edgePositions[i], b.edgePositions[i + 1], b.edgePositions[i + 2]]);
  }
  if (!pts.length) pts.push(info.a, info.b);
  const out: EntityRef[] = [];
  for (let f = 0; f < b.faces.length; f++) {
    const s = b.faceRanges[2 * f], n = b.faceRanges[2 * f + 1];
    const found = pts.map(() => false);
    for (let k = s; k < s + n; k++) {
      const v = b.indices[k] * 3;
      const x = b.positions[v], y = b.positions[v + 1], z = b.positions[v + 2];
      pts.forEach((p, j) => {
        if (!found[j] && Math.abs(x - p[0]) < tol && Math.abs(y - p[1]) < tol && Math.abs(z - p[2]) < tol) found[j] = true;
      });
      if (found.every(Boolean)) break;
    }
    if (found.every(Boolean)) out.push({ body: e.body, index: f });
  }
  return out;
}

/** 3D targets of the selected drawing items (views and dimensions of part drawings). */
export function linkTargets(sheet: Sheet, ids: Iterable<string>, bodies: BodyMesh[]): LinkTargets {
  const edges = new Map<string, EntityRef>(), faces = new Map<string, EntityRef>();
  let frame: LinkTargets["frame"] = null;
  const labels: string[] = [];
  let unresolved = 0;
  for (const id of ids) {
    const v = sheet.views.find((x) => x.id === id);
    if (v) {
      frame ??= { dir: v.dir, xAxis: v.xAxis };
      labels.push(`ビュー ${v.label || ""}`.trim());
      continue;
    }
    const a = sheet.annos.find((x) => x.id === id);
    if (!a || !("refs" in a) || !("view" in a)) continue;
    const view = sheet.views.find((x) => x.id === a.view);
    if (!view) continue;
    const parent = sheet.views.find((p) => p.id === view.parent);
    frame ??= { dir: view.dir, xAxis: view.xAxis };
    labels.push(a.type === "dim" ? "寸法" : "注記");
    for (const r of a.refs as GRef[]) {
      const e = edgeOfRef(r, bodies, view, parent);
      if (!e) {
        unresolved++;
        continue;
      }
      edges.set(key(e), e);
      for (const f of facesOfEdge(bodies, e)) faces.set(key(f), f);
    }
  }
  return { edges: [...edges.values()], faces: [...faces.values()], frame, label: labels.join("・") || "選択なし", unresolved };
}
