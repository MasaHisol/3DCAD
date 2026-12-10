import * as THREE from "three";
import type { BodyMesh } from "../../kernel/protocol";
import type { Vec3 } from "../../core/types";
import { batchGroups, boxMatrix, lodLevel, projectedDiameter, spatialChunks } from "../../assembly/largeAsm";
import { clusterSimplify, decimateEdges } from "../simplify";
import type { Viewport, BodyView } from "../viewport";

// Viewport batching of large assemblies: instanced batches, edge chunks and level of detail.

/** Zebra stripes from the reflected view direction (continuity / curvature check). */
/** Layer of batched bodies' own meshes: rendered offscreen only (picking, GPU picking). */
export const OFFSCREEN = 1;
export function coarseEdges(app: Viewport, d: BodyMesh): Float32Array {
  let e = app.coarseEdgeCache.get(d);
  if (!e) app.coarseEdgeCache.set(d, (e = decimateEdges(d.edgePositions, d.edgeRanges, 6)));
  return e;
}

export function coarseGeom(app: Viewport, g: THREE.BufferGeometry): THREE.BufferGeometry {
  let c = app.coarseGeoms.get(g);
  if (c) return c;
  c = g;
  const pos = g.getAttribute("position"), nor = g.getAttribute("normal");
  if (g.index && pos && nor && g.index.count >= 3 * 400) {
    const s = clusterSimplify(pos.array, nor.array, g.index.array, 8);
    if (s.indices.length * 2 < g.index.count && s.indices.length) {
      c = new THREE.BufferGeometry();
      c.setAttribute("position", new THREE.BufferAttribute(s.positions, 3));
      c.setAttribute("normal", new THREE.BufferAttribute(s.normals, 3));
      c.setIndex(new THREE.BufferAttribute(s.indices, 1));
      g.addEventListener("dispose", () => c!.dispose());
    }
  }
  app.coarseGeoms.set(g, c);
  return c;
}

export function markBatches(app: Viewport, edges = true) {
  app.meshBatchDirty = true;
  if (edges) app.edgeBatchDirty = true;
  app.invalidate();
}

export function batchable(app: Viewport, i: number): boolean {
  const b = app.bodies[i];
  return !!b?.shared && app.batching && !app.zebra && app.bodyOn[i] !== false && !app.proxied.has(i) && !app.unbatched.has(i) && !app.transparentBodies.has(i);
}

export function rebuildBatches(app: Viewport) {
  if (!app.batchLayer.parent) app.clipGroup.add(app.batchLayer);
  const L = OFFSCREEN;
  if (app.meshBatchDirty) {
    app.meshBatchDirty = false;
    for (const b of app.batches) {
      app.batchLayer.remove(b.mesh, b.coarse, b.box);
      b.mesh.dispose();
      b.coarse.dispose();
      b.box.dispose();
    }
    app.batches = [];
    app.bodies.forEach((b) => b.mesh.layers.set(0));
    const keys = app.bodies.map((b, i) => (app.style !== "wireframe" && app.batchable(i) && b.mesh.material instanceof THREE.MeshStandardMaterial ? `${b.mesh.geometry.uuid}|${b.mesh.material.uuid}` : null));
    const { batches } = batchGroups(keys, 2);
    for (const { items } of batches) {
      const first = app.bodies[items[0]].mesh;
      const geom = first.geometry;
      if (!geom.boundingBox) geom.computeBoundingBox();
      if (!geom.boundingSphere) geom.computeBoundingSphere();
      const mat = first.material as THREE.MeshStandardMaterial;
      const mesh = new THREE.InstancedMesh(geom, mat, items.length);
      const coarse = new THREE.InstancedMesh(app.coarseGeom(geom), mat, items.length);
      const box = new THREE.InstancedMesh(app.proxyGeom, mat, items.length);
      const bb = geom.boundingBox!;
      const unitBox = new THREE.Matrix4().fromArray(boxMatrix(bb.min.toArray() as Vec3, bb.max.toArray() as Vec3));
      const sph = geom.boundingSphere!;
      const mats: THREE.Matrix4[] = [], boxMats: THREE.Matrix4[] = [], centers: THREE.Vector3[] = [];
      let radius = 0;
      for (const i of items) {
        const v = app.bodies[i];
        const m = v.matrix ? v.matrix.clone() : new THREE.Matrix4();
        mats.push(m);
        boxMats.push(m.clone().multiply(unitBox));
        centers.push(sph.center.clone().applyMatrix4(m));
        radius = Math.max(radius, sph.radius * m.getMaxScaleOnAxis());
        v.mesh.layers.set(L);
      }
      for (const im of [mesh, coarse, box]) {
        im.frustumCulled = false; // culled per instance in updateLod
        im.castShadow = app.realistic;
        im.count = 0;
        app.batchLayer.add(im);
      }
      app.batches.push({ items, mesh, coarse, box, mats, boxMats, centers, radius });
    }
    app.hideTransparentMeshes();
  }
  if (app.edgeBatchDirty) {
    app.edgeBatchDirty = false;
    for (const c of app.edgeChunks) {
      app.batchLayer.remove(c.full, c.coarse);
      c.full.geometry.dispose();
      c.coarse.geometry.dispose();
    }
    app.edgeChunks = [];
    app.bodies.forEach((b) => b.edges.layers.set(0));
    const ids = app.style === "shaded" ? [] : app.bodies.flatMap((_, i) => (app.batchable(i) ? [i] : []));
    if (ids.length >= 2) {
      const sph = ids.map((i) => {
        const v = app.bodies[i], g = v.mesh.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const s = g.boundingSphere!.clone();
        if (v.matrix) s.applyMatrix4(v.matrix);
        return s;
      });
      const v3 = new THREE.Vector3();
      // segments of the chunk's bodies in assembly coordinates
      const merge = (chunk: number[], src: (v: BodyView) => ArrayLike<number>) => {
        let n = 0;
        for (const k of chunk) n += src(app.bodies[ids[k]]).length;
        const out = new Float32Array(n);
        let o = 0;
        for (const k of chunk) {
          const v = app.bodies[ids[k]], a = src(v);
          for (let j = 0; j + 2 < a.length; j += 3, o += 3) {
            v3.set(a[j], a[j + 1], a[j + 2]);
            if (v.matrix) v3.applyMatrix4(v.matrix);
            out[o] = v3.x;
            out[o + 1] = v3.y;
            out[o + 2] = v3.z;
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(out, 3));
        g.computeBoundingSphere();
        const lines = new THREE.LineSegments(g, app.edgeMaterial);
        app.batchLayer.add(lines);
        return lines;
      };
      for (const chunk of spatialChunks(sph.map((s) => s.center.toArray() as Vec3), 64)) {
        const full = merge(chunk, (v) => v.edges.geometry.getAttribute("position").array);
        const coarse = merge(chunk, (v) => app.coarseEdges(v.data));
        let maxR = 0;
        for (const k of chunk) {
          maxR = Math.max(maxR, sph[k].radius);
          app.bodies[ids[k]].edges.layers.set(L);
        }
        app.edgeChunks.push({ full, coarse, maxR });
      }
    }
  }
  app.lodKey = "";
}

/** Per-instance frustum culling and level of detail of the batches (when the view changed). */
export function updateLod(app: Viewport) {
  const cam = app.camera;
  const persp = app.perspective;
  const ps = app.pixelSize;
  const key = `${cam.matrixWorld.elements.map((x) => x.toPrecision(6)).join()}|${ps}|${persp}|${app.lod.coarsePx}|${app.lod.boxPx}|${app.lod.cullPx}|${app.edgeCullPx}|${app.el.clientWidth}`;
  if (key === app.lodKey) return;
  app.lodKey = key;
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const camPos = cam.getWorldPosition(new THREE.Vector3());
  const pixelAtUnit = persp ? (2 * Math.tan(THREE.MathUtils.degToRad(app.persp.fov / 2))) / Math.max(1, app.el.clientHeight) : 0;
  const diam = (c: THREE.Vector3, r: number) => projectedDiameter(r, ps, persp ? { distance: c.distanceTo(camPos), pixelAtUnit } : undefined);
  const s = new THREE.Sphere();
  const counts = { full: 0, coarse: 0, box: 0, none: 0 };
  for (const b of app.batches) {
    const same = b.coarse.geometry === b.mesh.geometry;
    let nf = 0, nc = 0, nb = 0;
    b.items.forEach((_, k) => {
      if (!frustum.intersectsSphere(s.set(b.centers[k], b.radius))) return void counts.none++;
      const lv = lodLevel(diam(b.centers[k], b.radius), app.lod);
      counts[lv]++;
      if (lv === "full" || (lv === "coarse" && same)) b.mesh.setMatrixAt(nf++, b.mats[k]);
      else if (lv === "coarse") b.coarse.setMatrixAt(nc++, b.mats[k]);
      else if (lv === "box") b.box.setMatrixAt(nb++, b.boxMats[k]);
    });
    for (const [im, c] of [[b.mesh, nf], [b.coarse, nc], [b.box, nb]] as const) {
      im.count = c;
      im.visible = c > 0;
      im.instanceMatrix.needsUpdate = true;
    }
  }
  app.lodCounts = counts;
  // edges: full detail near, decimated polylines further away, none for tiny parts
  const minPx = Math.max(app.edgeCullPx, 3 * app.lod.boxPx);
  for (const c of app.edgeChunks) {
    const bs = c.full.geometry.boundingSphere!;
    const d = frustum.intersectsSphere(bs) ? diam(bs.center, c.maxR) : 0;
    c.full.visible = d >= Math.max(minPx, app.lod.coarsePx);
    c.coarse.visible = !c.full.visible && d >= minPx;
  }
}
