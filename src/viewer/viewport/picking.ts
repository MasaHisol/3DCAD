import * as THREE from "three";
import type { PlaneDef, Vec3 } from "../../core/types";
import { TriangleBVH } from "../bvh";
import { keptByPlanes } from "../section";
import { COLORS } from "./bodies";
import type { Viewport, Pick } from "../viewport";

// Viewport picking (ray / GPU) and hover / selection / tag highlights.

export function samePick(a: Pick | null, b: Pick | null): boolean {
  if (!a || !b) return a === b;
  return a.kind === b.kind && a.body === b.body && a.index === b.index && a.key === b.key && (a.kind !== "ref" || a.index >= 0 || a.point.every((v, i) => v === b.point[i]));
}
export function ndc(app: Viewport, e: { clientX: number; clientY: number }): THREE.Vector2 {
  const r = app.renderer.domElement.getBoundingClientRect();
  return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
}

export function ray(app: Viewport, e: { clientX: number; clientY: number }): THREE.Ray {
  app.raycaster.setFromCamera(app.ndc(e), app.camera);
  return app.raycaster.ray.clone();
}

/** Intersection of the cursor ray with a plane, in world coordinates. */
export function rayPlane(app: Viewport, e: { clientX: number; clientY: number }, p: PlaneDef): THREE.Vector3 | null {
  const ray = app.ray(e);
  const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...p.normal), new THREE.Vector3(...p.origin));
  return ray.intersectPlane(pl, new THREE.Vector3());
}

export function pick(app: Viewport, e: { clientX: number; clientY: number }, kinds = app.pickKinds): Pick | null {
  app.raycaster.setFromCamera(app.ndc(e), app.camera);
  const ps = app.pixelSize;
  app.raycaster.params.Line = { threshold: ps * 6 };
  const cands: (Pick & { dist: number; prio: number })[] = [];
  const views = app.pickViews;
  const meshes = views.map((b) => b.mesh);
  // hidden bodies (and the ones Alt+click hid for the moment) are not picked
  const kept = (h: THREE.Intersection) => app.bodyOn[h.object.userData.body as number] !== false && keptByPlanes(app.clipPlanes, h.point);
  let meshHits: THREE.Intersection[];
  // the ID buffer pays off when the ray crosses many bodies' bounds (dense
  // assemblies); a few candidates are tested faster by their BVHs directly
  const gpu = app.style === "wireframe" || app.rayCandidates(meshes) < app.gpuPickMinCandidates ? undefined : app.gpuPick(e);
  if (gpu === null) meshHits = []; // background under the cursor
  else if (gpu) {
    // the ID buffer names the body: exact point from that body's BVH only
    meshHits = app.intersectMeshes([meshes[gpu.body]]).filter(kept);
    if (!meshHits.length) meshHits = app.intersectMeshes(meshes).filter(kept);
  } else meshHits = app.intersectMeshes(meshes).filter(kept);
  const firstMesh = app.style === "wireframe" ? undefined : meshHits[0];
  const occl = firstMesh ? firstMesh.distance + ps * 2 : Infinity;
  if (kinds.has("face") && firstMesh) {
    const bi = firstMesh.object.userData.body as number;
    const fi = app.faceOfTriangle(bi, firstMesh.faceIndex!);
    if (fi >= 0) cands.push({ kind: "face", body: bi, index: fi, point: firstMesh.point.toArray() as Vec3, dist: firstMesh.distance, prio: 2 });
  }
  if (kinds.has("edge")) {
    const lines = views.map((b) => b.edges);
    for (const h of app.raycaster.intersectObjects(lines, false)) {
      if (h.distance > occl) continue;
      const bi = views.findIndex((b) => b.edges === h.object);
      if (app.bodyOn[bi] === false) continue;
      const seg = Math.floor((h.index ?? 0) / 2);
      const ei = views[bi].segEdge[seg];
      const pt = (h.pointOnLine ?? h.point).toArray() as Vec3;
      cands.push({ kind: "edge", body: bi, index: ei, point: pt, dist: h.distance - ps * 4, prio: 1 });
      break;
    }
  }
  if (kinds.has("plane") || kinds.has("axis") || kinds.has("point")) {
    const objs = app.refs.filter((r) => kinds.has(r.kind) && r.object.visible).map((r) => r.pickMesh);
    for (const h of app.raycaster.intersectObjects(objs, false)) {
      const ref = app.refs.find((r) => r.pickMesh === h.object)!;
      if (ref.kind === "plane" && h.distance > occl) continue;
      cands.push({ kind: ref.kind, body: -1, index: -1, key: ref.key, point: h.point.toArray() as Vec3, dist: h.distance, prio: ref.kind === "plane" ? 3 : 0 });
      break;
    }
  }
  if (kinds.has("ref") && app.refModels.some((r) => r.visible)) {
    for (const r of app.refModels) {
      if (!r.visible) continue;
      if (r.kind === "points") {
        // screen-space tolerance: a few pixels around the drawn point
        app.raycaster.params.Points = { threshold: ps * Math.max(4, r.pointSize) };
        const hits = app.raycaster.intersectObject(r.object, true).filter((h) => h.distance <= occl);
        // nearest to the ray, then nearest to the eye
        hits.sort((a, b) => (a.distanceToRay ?? 0) - (b.distanceToRay ?? 0) || a.distance - b.distance);
        const h = hits[0];
        if (h && h.index !== undefined) {
          const pos = (h.object as THREE.Points).geometry.getAttribute("position") as THREE.BufferAttribute;
          const pt = new THREE.Vector3(pos.getX(h.index), pos.getY(h.index), pos.getZ(h.index)).applyMatrix4(h.object.matrixWorld);
          cands.push({ kind: "ref", body: -1, index: h.index, key: r.id, point: pt.toArray() as Vec3, dist: h.distance - ps * 6, prio: 0 });
        }
      } else {
        const h = app.raycaster.intersectObject(r.object, true).filter((x) => keptByPlanes(app.clipPlanes, x.point))[0];
        if (h && h.distance <= occl + ps * 2) cands.push({ kind: "ref", body: -1, index: -1, key: r.id, point: h.point.toArray() as Vec3, dist: h.distance, prio: 2 });
      }
    }
  }
  const filtered = app.pickFilter ? cands.filter((c) => app.pickFilter!(c)) : cands;
  if (!filtered.length) return null;
  // edges win when the cursor is near them; otherwise the closest hit
  filtered.sort((a, b) => a.prio - b.prio || a.dist - b.dist);
  const edge = filtered.find((c) => c.kind === "edge" || c.kind === "axis" || c.kind === "point" || (c.kind === "ref" && c.index >= 0));
  const best = edge ?? filtered.sort((a, b) => a.dist - b.dist)[0];
  const { dist: _d, prio: _p, ...pick } = best;
  void _d;
  void _p;
  return pick;
}

/** Number of meshes whose bounding sphere the current ray crosses (stops counting at the threshold). */
export function rayCandidates(app: Viewport, meshes: THREE.Mesh[]): number {
  const ray = app.raycaster.ray, sph = new THREE.Sphere();
  let n = 0;
  for (const m of meshes) {
    const g = m.geometry;
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (ray.intersectsSphere(sph.copy(g.boundingSphere!).applyMatrix4(m.matrixWorld)) && ++n >= app.gpuPickMinCandidates) break;
  }
  return n;
}

/**
 * Body and face under the cursor from the GPU ID buffer: null for
 * background, undefined when unavailable (WebGPU, no float buffers).
 */
export function gpuPick(app: Viewport, e: { clientX: number; clientY: number }): { body: number; face: number; depth: number } | null | undefined {
  if (!app.gpuPicking || !app.gpuPicker?.supported || app.backend.kind !== "webgl") {
    app.pickStats.fallback++;
    return undefined;
  }
  const rect = app.renderer.domElement.getBoundingClientRect();
  const cam = app.camera;
  cam.updateMatrixWorld();
  const key = `${app.pickVersion}|${cam.matrixWorld.elements.join(",")}|${(cam as THREE.OrthographicCamera).projectionMatrix.elements.join(",")}`;
  app.model.updateMatrixWorld(true);
  const views = app.pickViews;
  const res = app.gpuPicker.pick(
    views.map((v) => v.mesh),
    (i) => views[i]?.data.faceRanges,
    cam,
    rect.width,
    rect.height,
    e.clientX - rect.left,
    e.clientY - rect.top,
    app.clipPlanes,
    key,
  );
  if (res === undefined) app.pickStats.fallback++;
  else app.pickStats.gpu++;
  return res;
}

/** World point on the model under the cursor (for zoom/orbit pivots). */
export function surfacePoint(app: Viewport, e: { clientX: number; clientY: number }): THREE.Vector3 | null {
  app.raycaster.setFromCamera(app.ndc(e), app.camera);
  const hit = app.intersectMeshes(app.bodies.map((b) => b.mesh))[0];
  return hit ? hit.point : null;
}

/**
 * Ray hits on body meshes (sorted by distance) like Raycaster.intersectObjects,
 * but each mesh is tested through its bounding sphere and a triangle BVH.
 */
export function intersectMeshes(app: Viewport, meshes: THREE.Mesh[]): THREE.Intersection[] {
  const ray = app.raycaster.ray, near = app.raycaster.near, far = app.raycaster.far;
  const out: THREE.Intersection[] = [];
  const sph = new THREE.Sphere(), inv = new THREE.Matrix4(), lr = new THREE.Ray();
  for (const mesh of meshes) {
    const g = mesh.geometry;
    const pos = g.getAttribute("position") as THREE.BufferAttribute | undefined;
    if (!pos || !g.index || Array.isArray(mesh.material)) {
      out.push(...app.raycaster.intersectObject(mesh, false));
      continue;
    }
    if (!g.boundingSphere) g.computeBoundingSphere();
    if (!ray.intersectsSphere(sph.copy(g.boundingSphere!).applyMatrix4(mesh.matrixWorld))) continue;
    let e = app.bvhs.get(pos.array);
    if (!e || e.index !== g.index.array) {
      e = { index: g.index.array, bvh: new TriangleBVH(pos.array, g.index.array) };
      app.bvhs.set(pos.array, e);
    }
    lr.copy(ray).applyMatrix4(inv.copy(mesh.matrixWorld).invert());
    lr.direction.normalize();
    const cull = (mesh.material as THREE.Material).side === THREE.FrontSide;
    for (const h of e.bvh.raycast(lr.origin.toArray(), lr.direction.toArray(), 0, Infinity, cull)) {
      const point = lr.at(h.t, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
      const distance = ray.origin.distanceTo(point);
      if (distance < near || distance > far) continue;
      out.push({ distance, point, object: mesh, faceIndex: h.tri, face: null });
    }
  }
  return out.sort((a, b) => a.distance - b.distance);
}

export function faceOfTriangle(app: Viewport, bi: number, tri: number): number {
  const r = app.pickViews[bi].data.faceRanges;
  const idx = tri * 3;
  for (let i = 0; i < r.length / 2; i++) if (idx >= r[i * 2] && idx < r[i * 2] + r[i * 2 + 1]) return i;
  return -1;
}

export function setHover(app: Viewport, p: Pick | null) {
  if (samePick(p, app.hover)) return;
  app.hover = p;
  app.refreshHighlight(app.hoverObj, p ? [p] : [], COLORS.hover, true);
  app.onHoverChange?.(p);
}

export function setSelection(app: Viewport, list: Pick[]) {
  app.selection = list;
  app.refreshHighlights();
  app.onSelectionChange?.();
}

/**
 * Persistent coloured face groups (e.g. analysis boundary sets), drawn under
 * the hover/selection highlights so every set stays visible at once.
 */
export function setTagged(app: Viewport, tags: { picks: Pick[]; color: string; opacity?: number }[]) {
  app.tags = tags.map((t) => ({ picks: t.picks, color: t.color, opacity: t.opacity ?? 0.6 }));
  app.refreshTags();
}

export function refreshTags(app: Viewport) {
  app.tagObj.children.forEach((c) => ((c as THREE.Mesh).material as THREE.Material)?.dispose?.());
  app.tagObj.clear();
  for (const t of app.tags)
    for (const p of t.picks) {
      if (p.kind !== "face") continue;
      const g = app.faceGeometry(p.body, p.index);
      if (!g) continue;
      const m = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          color: t.color,
          transparent: true,
          opacity: t.opacity,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
          clippingPlanes: app.clipPlanes,
        }),
      );
      app.applyBodyMatrix(m, p.body);
      app.tagObj.add(m);
    }
  app.invalidate();
}

export function refreshHighlights(app: Viewport) {
  app.refreshTags();
  app.refreshHighlight(app.selectObj, app.selection, COLORS.select, false);
  app.refreshHighlight(app.hoverObj, app.hover ? [app.hover] : [], COLORS.hover, true);
}

export function refreshHighlight(app: Viewport, group: THREE.Group, picks: Pick[], color: THREE.Color, isHover: boolean) {
  group.children.forEach((c) => {
    const m = (c as THREE.Mesh).material as THREE.Material;
    m?.dispose?.();
  });
  group.clear();
  for (const p of picks) {
    if (p.kind === "face") {
      const g = app.faceGeometry(p.body, p.index);
      if (!g) continue;
      const m = new THREE.Mesh(
        g,
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: isHover ? 0.35 : 0.45,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -2,
          clippingPlanes: app.clipPlanes,
        }),
      );
      app.applyBodyMatrix(m, p.body);
      group.add(m);
    } else if (p.kind === "edge") {
      const g = app.edgeGeometry(p.body, p.index);
      if (!g) continue;
      const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color, linewidth: 2, depthTest: false }));
      l.renderOrder = 10;
      app.applyBodyMatrix(l, p.body);
      group.add(l);
      // thick look: a few offset copies are not portable; draw end markers instead
    } else if (p.kind === "ref") {
      // a marker at the picked point (constant screen size)
      const r = app.pixelSize * (isHover ? 5 : 6);
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));
      m.position.set(...p.point);
      m.renderOrder = 12;
      group.add(m);
    } else if (p.key) {
      const ref = app.refs.find((r) => r.key === p.key);
      if (!ref) continue;
      const clone = ref.pickMesh.clone() as THREE.Mesh;
      clone.material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false });
      if ((clone as unknown as THREE.Line).isLine) clone.material = new THREE.LineBasicMaterial({ color });
      clone.applyMatrix4(ref.object.matrixWorld);
      group.add(clone);
    }
  }
  app.invalidate();
}

export function applyBodyMatrix(app: Viewport, o: THREE.Object3D, bi: number) {
  const m = app.pickViews[bi]?.matrix;
  if (!m) return;
  o.matrixAutoUpdate = false;
  o.matrix.copy(m);
}
