import * as THREE from "three";
import type { PlaneDef, Vec3 } from "../../core/types";
import type { Viewport, RefModel } from "../viewport";

// Viewport reference models (point clouds, meshes) and work geometry display.

export function planeMatrix(p: PlaneDef): THREE.Matrix4 {
  const x = new THREE.Vector3(...p.xDir).normalize();
  const z = new THREE.Vector3(...p.normal).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  m.setPosition(new THREE.Vector3(...p.origin));
  return m;
}
/** Adds a point cloud (positions in mm, optional rgb 0..1). */
export function addPointCloud(app: Viewport, id: string, name: string, positions: Float32Array, colors?: Float32Array, pointSize = 2): RefModel {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  if (colors) g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  const mat = new THREE.PointsMaterial({ size: pointSize, sizeAttenuation: false, vertexColors: !!colors, color: colors ? 0xffffff : 0x5b8bd9 });
  const pts = new THREE.Points(g, mat);
  const r: RefModel = { id, name, kind: "points", object: pts, count: positions.length / 3, pointSize, color: colors ? null : "#5b8bd9", visible: true };
  app.refModels.push(r);
  app.refModelLayer.add(pts);
  app.invalidate();
  return r;
}

/** Adds display-only meshes (e.g. an IFC building), one per colour. */
export function addRefMeshes(app: Viewport, id: string, name: string, parts: { positions: Float32Array; indices: Uint32Array; color: string; opacity?: number }[]): RefModel {
  const grp = new THREE.Group();
  let tris = 0;
  for (const p of parts) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(p.positions, 3));
    g.setIndex(new THREE.BufferAttribute(p.indices, 1));
    g.computeVertexNormals();
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const op = p.opacity ?? 1;
    const m = new THREE.MeshStandardMaterial({ color: p.color, metalness: 0.02, roughness: 0.75, side: THREE.DoubleSide, transparent: op < 1, opacity: op, depthWrite: op >= 1 });
    grp.add(new THREE.Mesh(g, m));
    tris += p.indices.length / 3;
  }
  const r: RefModel = { id, name, kind: "mesh", object: grp, count: tris, pointSize: 0, color: null, visible: true };
  app.refModels.push(r);
  app.refModelLayer.add(grp);
  app.invalidate();
  return r;
}

export function removeRefModel(app: Viewport, id: string) {
  const i = app.refModels.findIndex((r) => r.id === id);
  if (i < 0) return;
  const r = app.refModels[i];
  r.object.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    (m.material as THREE.Material | undefined)?.dispose?.();
  });
  app.refModelLayer.remove(r.object);
  app.refModels.splice(i, 1);
  app.invalidate();
}

export function setRefModelStyle(app: Viewport, id: string, opts: { pointSize?: number; color?: string | null; visible?: boolean }) {
  const r = app.refModels.find((x) => x.id === id);
  if (!r) return;
  if (opts.visible !== undefined) (r.visible = opts.visible), (r.object.visible = opts.visible);
  if (r.kind === "points") {
    const m = (r.object as THREE.Points).material as THREE.PointsMaterial;
    if (opts.pointSize !== undefined) (r.pointSize = opts.pointSize), (m.size = opts.pointSize);
    if (opts.color !== undefined) {
      const hasColors = !!(r.object as THREE.Points).geometry.getAttribute("color");
      r.color = opts.color ?? (hasColors ? null : "#5b8bd9");
      m.vertexColors = r.color === null;
      m.color.set(r.color ?? "#ffffff");
      m.needsUpdate = true;
    }
  } else if (opts.color !== undefined) {
    r.color = opts.color;
    r.object.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m) return;
      m.userData.orig ??= m.color.getHexString();
      m.color.set(opts.color ?? `#${m.userData.orig}`);
    });
  }
  app.invalidate();
}

export function setRefs(app: Viewport, list: { key: string; kind: "plane" | "axis" | "point"; plane?: PlaneDef; dir?: Vec3; origin?: Vec3; label: string; size?: number }[]) {
  app.refLayer.clear();
  app.refs = [];
  const size = list[0]?.size ?? 50;
  for (const r of list) {
    const g = new THREE.Group();
    let pickMesh: THREE.Object3D;
    if (r.kind === "plane" && r.plane) {
      const geo = new THREE.PlaneGeometry(size, size);
      const fill = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: "#f2c94c", transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }),
      );
      const border = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: "#c8a02c" }));
      g.add(fill, border);
      const m = planeMatrix(r.plane);
      g.applyMatrix4(m);
      pickMesh = fill;
    } else if (r.kind === "axis" && r.dir) {
      const d = new THREE.Vector3(...r.dir);
      const o = new THREE.Vector3(...(r.origin ?? [0, 0, 0]));
      const geo = new THREE.BufferGeometry().setFromPoints([d.clone().multiplyScalar(-size * 0.7).add(o), d.clone().multiplyScalar(size * 0.7).add(o)]);
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: "#c8a02c" }));
      g.add(line);
      pickMesh = line;
    } else {
      const sp = new THREE.Mesh(new THREE.SphereGeometry(size * 0.025, 12, 8), new THREE.MeshBasicMaterial({ color: "#c8a02c" }));
      if (r.origin) sp.position.set(...r.origin);
      g.add(sp);
      pickMesh = sp;
    }
    pickMesh.userData.refKey = r.key;
    app.refLayer.add(g);
    app.refs.push({ key: r.key, kind: r.kind, object: g, pickMesh, plane: r.plane, label: r.label });
  }
  app.invalidate();
}
