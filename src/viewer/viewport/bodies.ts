import * as THREE from "three";
import type { BodyMesh, ThreadInfo } from "../../kernel/protocol";
import type { Vec3 } from "../../core/types";
import { edgeVisibleAtZoom } from "../../assembly/largeAsm";
import type { Viewport, VisualStyle, BodyView, SharedGeom } from "../viewport";

// Viewport bodies: per-body views, materials, colours, visibility, proxies, display style and result / preview overlays.

export const COLORS = {
  hover: new THREE.Color("#ff9d2e"),
  select: new THREE.Color("#1f8fff"),
  edge: new THREE.Color("#1d1f24"),
};
/** Surface bodies (open shells) are drawn in this colour, both sides visible. */
export const SURFACE_COLOR = "#e9a23b";
export function zebraMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
    uniforms: { stripes: { value: 14 } },
    vertexShader: `varying vec3 vN; varying vec3 vV;
      void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vV = mv.xyz; vN = normalMatrix * normal; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float stripes; varying vec3 vN; varying vec3 vV;
      void main() {
        vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n;
        vec3 r = reflect(normalize(vV), n);
        float s = smoothstep(-0.08, 0.08, sin(r.y * stripes));
        float shade = 0.55 + 0.45 * abs(n.z);
        gl_FragColor = vec4(vec3(mix(0.08, 1.0, s) * shade), 1.0);
      }`,
  });
}
export function materialFor(app: Viewport, bi: number): THREE.MeshStandardMaterial {
  if (app.zebra) {
    // the zebra shader is GLSL: WebGPU shows a normal-shaded fallback
    if (app.backend.kind === "webgpu") return (app.zebraGpuMat ??= new THREE.MeshNormalMaterial({ side: THREE.DoubleSide })) as unknown as THREE.MeshStandardMaterial;
    return (app.zebraMat ??= zebraMaterial()) as unknown as THREE.MeshStandardMaterial;
  }
  if (app.surfaceBodies.has(bi)) {
    // surfaces: own colour, both sides lit and pickable
    const hl = app.highlighted.has(bi);
    const key = hl ? "hl" : "n";
    let m = app.surfaceMats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: SURFACE_COLOR, metalness: 0.05, roughness: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      if (hl) (m.emissive.set("#1f6feb"), (m.emissiveIntensity = 0.35));
      app.surfaceMats.set(key, m);
    }
    m.clippingPlanes = app.material.clippingPlanes;
    return m;
  }
  const color = app.bodyColors[bi];
  const hl = app.highlighted.has(bi);
  if (!color && !hl) return app.material;
  const key = `${color ?? "base"}|${hl ? 1 : 0}`;
  let m = app.colorMats.get(key);
  if (!m) {
    m = app.material.clone();
    if (color) m.color.set(color);
    m.metalness = app.material.metalness;
    m.roughness = app.material.roughness;
    if (hl) {
      m.emissive.set("#1f6feb");
      m.emissiveIntensity = 0.35;
    }
    m.clippingPlanes = app.material.clippingPlanes;
    app.colorMats.set(key, m);
  }
  return m;
}

/** Extra see-through meshes drawn on top (e.g. interference volumes, world mm); empty clears. */
export function setOverlayMeshes(app: Viewport, list: { positions: Float32Array; indices: Uint32Array; color: string; opacity?: number }[]) {
  if (app.overlays) {
    app.scene.remove(app.overlays);
    app.overlays.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.geometry.dispose(), (o.material as THREE.Material).dispose());
    });
    app.overlays = null;
  }
  if (list.length) {
    app.overlays = new THREE.Group();
    app.overlays.name = "overlays";
    for (const m of list) {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
      g.setIndex(new THREE.BufferAttribute(m.indices, 1));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: m.color, transparent: true, opacity: m.opacity ?? 0.75, depthTest: false, side: THREE.DoubleSide }));
      mesh.renderOrder = 10;
      app.overlays.add(mesh);
    }
    app.scene.add(app.overlays);
  }
  app.invalidate();
}

/** Number of overlay meshes shown (tests). */
export function overlayCount(app: Viewport): number {
  return app.overlays?.children.length ?? 0;
}

/** Whether a body is shown (setBodyVisible). */
export function isBodyOn(app: Viewport, i: number): boolean {
  return app.bodyOn[i] !== false;
}

/** Replaces the body colours (colour overrides of the view menu); undefined = default colour. */
export function setBodyColors(app: Viewport, colors: (string | undefined)[]) {
  app.bodyColors = colors;
  app.bodies.forEach((b, i) => (b.mesh.material = app.materialFor(i)));
  app.markBatches(false);
  if (app.bodyOpacity.size) app.applyTransparency();
  app.invalidate();
}

/** Tint whole bodies (e.g. the selected assembly component). */
export function setBodyHighlight(app: Viewport, indices: Set<number>) {
  app.highlighted = indices;
  app.bodies.forEach((b, i) => (b.mesh.material = app.materialFor(i)));
  app.markBatches(false);
}

export function sharedGeom(app: Viewport, data: BodyMesh): SharedGeom {
  let s = app.geomCache.get(data);
  if (!s) {
    const v = app.buildView(data, 0, true, false);
    s = { geom: v.mesh.geometry, edges: v.edges.geometry, segEdge: v.segEdge };
    app.geomCache.set(data, s);
  }
  return s;
}

export function buildView(app: Viewport, data: BodyMesh, bi: number, forPick: boolean, share = false): BodyView {
  if (share) {
    const s = app.sharedGeom(data);
    const mesh = new THREE.Mesh(s.geom, app.materialFor(bi));
    mesh.userData.body = bi;
    const back = new THREE.Mesh(s.geom, app.backMaterial);
    back.visible = app.clipPlanes.length > 0 && !app.sectionCaps;
    const edges = new THREE.LineSegments(s.edges, app.edgeMaterial);
    const hidden = new THREE.LineSegments(s.edges, app.hiddenMaterial);
    hidden.renderOrder = -1;
    hidden.visible = false;
    return { data, mesh, back, edges, hidden, segEdge: s.segEdge, faceGeoms: new Map(), edgeGeoms: new Map(), shared: true };
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute("position", new THREE.BufferAttribute(data.positions, 3));
  geom.setAttribute("normal", new THREE.BufferAttribute(data.normals, 3));
  geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geom.computeBoundingSphere();
  const mesh = new THREE.Mesh(geom, forPick ? app.pickMaterial : app.materialFor(bi));
  mesh.userData.body = bi;
  const back = new THREE.Mesh(geom, app.backMaterial);
  back.visible = !forPick && app.clipPlanes.length > 0 && !app.sectionCaps;
  // convert edge polylines into segments, remembering which edge each belongs to
  const segs: number[] = [];
  const segEdge: number[] = [];
  const P = data.edgePositions;
  for (let ei = 0; ei < data.edges.length; ei++) {
    const s = data.edgeRanges[ei * 2], n = data.edgeRanges[ei * 2 + 1];
    for (let k = 0; k + 1 < n; k++) {
      const i0 = (s + k) * 3, i1 = (s + k + 1) * 3;
      segs.push(P[i0], P[i0 + 1], P[i0 + 2], P[i1], P[i1 + 1], P[i1 + 2]);
      segEdge.push(ei);
    }
  }
  const eg = new THREE.BufferGeometry();
  eg.setAttribute("position", new THREE.Float32BufferAttribute(segs, 3));
  eg.computeBoundingSphere();
  const edges = new THREE.LineSegments(eg, forPick ? app.pickEdgeMaterial : app.edgeMaterial);
  const hidden = new THREE.LineSegments(eg, app.hiddenMaterial);
  hidden.computeLineDistances();
  hidden.renderOrder = -1;
  hidden.visible = false;
  return { data, mesh, back, edges, hidden, segEdge: Uint32Array.from(segEdge), faceGeoms: new Map(), edgeGeoms: new Map() };
}

export function disposeViews(app: Viewport, views: BodyView[]) {
  for (const b of views) {
    if (!b.shared) {
      b.mesh.geometry.dispose();
      b.edges.geometry.dispose();
    }
    b.faceGeoms.forEach((g) => g.dispose());
    b.edgeGeoms.forEach((g) => g.dispose());
  }
}

export function placeView(app: Viewport, v: BodyView, m?: THREE.Matrix4) {
  v.matrix = m;
  for (const o of [v.mesh, v.back, v.edges, v.hidden]) {
    if (m) {
      o.matrixAutoUpdate = false;
      o.matrix.copy(m);
      o.matrixWorldNeedsUpdate = true;
    } else o.matrixAutoUpdate = true;
  }
}

/** Move one body (fast path while dragging assembly components). */
export function setBodyMatrix(app: Viewport, i: number, m: THREE.Matrix4) {
  const v = app.bodies[i];
  if (!v) return;
  app.placeView(v, m.clone());
  if (!app.unbatched.has(i)) {
    app.unbatched.add(i);
    app.markBatches();
  }
  if (app.pickViews !== app.bodies && app.pickViews[i]) app.placeView(app.pickViews[i], m.clone());
  app.pickVersion++;
  if (app.clipPlanes.length && app.sectionCaps) app.capsDirty = true;
  if (app.transparentBodies.has(i)) app.applyTransparency();
  app.refreshHighlights();
}

/** Show the given bodies as proxies (their meshes and edges are hidden but still picked). */
export function setBodyProxied(app: Viewport, indices: Set<number>) {
  app.proxied = indices;
  app.applyStyle();
}

/**
 * Bounding-box proxies (lightweight display / load placeholders) drawn as one
 * InstancedMesh. `matrix` maps the unit cube to the box (column-major).
 */
export function setProxyBoxes(app: Viewport, items: { matrix: number[]; color?: string }[]) {
  for (const c of [...app.proxyLayer.children]) {
    app.proxyLayer.remove(c);
    (c as THREE.InstancedMesh).dispose();
  }
  if (!app.proxyLayer.parent) app.scene.add(app.proxyLayer);
  if (items.length) {
    const im = new THREE.InstancedMesh(app.proxyGeom, app.proxyMat, items.length);
    const m = new THREE.Matrix4(), col = new THREE.Color();
    items.forEach((it, i) => {
      im.setMatrixAt(i, m.fromArray(it.matrix));
      im.setColorAt(i, col.set(it.color ?? "#9aa4b2"));
    });
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    app.proxyLayer.add(im);
  }
  app.invalidate();
}

/** Edges of small bodies are hidden when zoomed out (edgeCullPx > 0). */
export function cullEdges(app: Viewport) {
  if (app.style === "shaded") return;
  const ps = app.pixelSize;
  const key = app.edgeCullPx > 0 ? `${app.edgeCullPx}|${ps.toPrecision(3)}|${app.bodies.length}` : "off";
  if (key === app.edgeCullState) return;
  const was = app.edgeCullState;
  app.edgeCullState = key;
  if (key === "off" && was === "") return;
  app.bodies.forEach((b, i) => {
    if (app.proxied.has(i) || !b.mesh.visible && app.style !== "wireframe") return;
    const r = b.mesh.geometry.boundingSphere?.radius ?? Infinity;
    b.edges.visible = edgeVisibleAtZoom(r, ps, app.edgeCullPx);
  });
}

/** Renderer statistics (geometries / textures in GPU memory, last frame draw calls / triangles). */
export function stats(app: Viewport) {
  const i = app.renderer.info;
  return {
    geometries: i.memory.geometries,
    textures: i.memory.textures,
    calls: app.frameInfo.calls,
    triangles: app.frameInfo.triangles,
    bodies: app.bodies.length,
    sharedGeometries: app.geomCache.size,
    batches: app.batches.length,
    batchedBodies: app.batches.reduce((n, b) => n + b.items.length, 0),
    edgeChunks: app.edgeChunks.length,
    lod: { ...app.lodCounts },
  };
}

/**
 * Analysis result display: per-vertex colours and optionally displaced
 * vertex positions for each body. `null` restores the normal display.
 */
export function setResult(app: Viewport, per: ({ colors: Float32Array; positions?: Float32Array } | null)[] | null) {
  app.bodies.forEach((b, bi) => {
    const r = per?.[bi] ?? null;
    if (r && b.shared) {
      // results differ per instance: give this body its own geometry
      const own = b.mesh.geometry.clone();
      b.mesh.geometry = own;
      b.back.geometry = own;
      b.edges.geometry = b.edges.geometry.clone();
      b.hidden.geometry = b.edges.geometry;
      b.shared = false;
    }
    const g = b.mesh.geometry;
    if (r) {
      g.setAttribute("color", new THREE.BufferAttribute(r.colors, 3));
      g.setAttribute("position", new THREE.BufferAttribute(r.positions ?? b.data.positions, 3));
      if (r.positions) g.computeVertexNormals();
      else g.setAttribute("normal", new THREE.BufferAttribute(b.data.normals, 3));
      b.mesh.material = app.resultMaterial;
      b.edges.visible = !r.positions && app.style !== "shaded";
    } else {
      g.deleteAttribute("color");
      g.setAttribute("position", new THREE.BufferAttribute(b.data.positions, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(b.data.normals, 3));
      b.mesh.material = app.materialFor(bi);
      b.edges.visible = app.style !== "shaded";
    }
    g.computeBoundingSphere();
  });
  app.markBatches();
}

/** Show a separate mesh (e.g. an optimised shape) instead of the bodies; null restores. */
export function setPreviewMesh(app: Viewport, m: { positions: Float32Array; indices: Uint32Array; colors?: Float32Array } | null, color = "#6aa7e8") {
  if (app.preview) {
    app.scene.remove(app.preview);
    app.preview.geometry.dispose();
    (app.preview.material as THREE.Material).dispose();
    app.preview = null;
  }
  for (const b of app.bodies) {
    b.mesh.visible = !m && app.style !== "wireframe";
    b.edges.visible = !m && app.style !== "shaded";
  }
  if (m) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    if (m.colors) g.setAttribute("color", new THREE.BufferAttribute(m.colors, 3));
    g.computeVertexNormals();
    app.preview = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: m.colors ? "#ffffff" : color, vertexColors: !!m.colors, roughness: 0.55, metalness: 0.05, side: THREE.DoubleSide }));
    app.scene.add(app.preview);
  }
  app.invalidate();
}

/** Toolpath overlay: cutting (solid) and rapid (dashed) line segments in world mm; null clears. */
export function setToolpath(app: Viewport, cut: Float32Array | null, rapid?: Float32Array) {
  if (app.toolpath) {
    app.scene.remove(app.toolpath);
    for (const c of app.toolpath.children as THREE.LineSegments[]) {
      c.geometry.dispose();
      (c.material as THREE.Material).dispose();
    }
    app.toolpath = null;
  }
  if (cut) {
    app.toolpath = new THREE.Group();
    const mk = (pos: Float32Array, mat: THREE.LineBasicMaterial | THREE.LineDashedMaterial) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      const l = new THREE.LineSegments(g, mat);
      l.computeLineDistances();
      l.renderOrder = 10;
      app.toolpath!.add(l);
    };
    mk(cut, new THREE.LineBasicMaterial({ color: 0x1f6fe0, depthTest: false, transparent: true, opacity: 0.9 }));
    if (rapid?.length) mk(rapid, new THREE.LineDashedMaterial({ color: 0xd04040, dashSize: 2, gapSize: 1.5, depthTest: false, transparent: true, opacity: 0.7 }));
    app.scene.add(app.toolpath);
  }
  app.invalidate();
}

/** Dashed trail lines (exploded views). */
export function setTrails(app: Viewport, segs: [Vec3, Vec3][]) {
  for (const c of [...app.trailLayer.children]) {
    app.trailLayer.remove(c);
    (c as THREE.LineSegments).geometry.dispose();
  }
  if (segs.length) {
    const g = new THREE.BufferGeometry().setFromPoints(segs.flat().map((p) => new THREE.Vector3(...p)));
    const l = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: 0x2b7de9, dashSize: 3, gapSize: 2 }));
    l.computeLineDistances();
    app.trailLayer.add(l);
  }
  app.invalidate();
}

export function setThreads(app: Viewport, threads: ThreadInfo[]) {
  for (const c of [...app.threadLayer.children]) {
    app.threadLayer.remove(c);
    (c as THREE.Line).geometry.dispose();
  }
  const mat = new THREE.LineBasicMaterial({ color: 0x3d4652, transparent: true, opacity: 0.75 });
  for (const t of threads) {
    const dir = new THREE.Vector3(...t.dir).normalize();
    const u = new THREE.Vector3(Math.abs(dir.x) < 0.9 ? 1 : 0, Math.abs(dir.x) < 0.9 ? 0 : 1, 0).cross(dir).normalize();
    const v = dir.clone().cross(u);
    // the visible wall: drilled wall of a tapped hole, crest of a bolt
    const r = t.internal ? (t.minor / 2) * 0.997 : (t.major / 2) * 1.003;
    let pitch = t.pitch;
    while (t.length / pitch > 300) pitch *= 2;
    const turns = t.length / pitch, steps = Math.max(24, Math.ceil(turns * 36));
    const pts: THREE.Vector3[] = [];
    const o = new THREE.Vector3(...t.origin);
    for (let i = 0; i <= steps; i++) {
      const k = i / steps, a = k * turns * Math.PI * 2;
      pts.push(o.clone().addScaledVector(dir, k * t.length).addScaledVector(u, Math.cos(a) * r).addScaledVector(v, Math.sin(a) * r));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), mat);
    line.renderOrder = 2;
    app.threadLayer.add(line);
  }
  app.invalidate();
}

export function setBodies(app: Viewport, bodies: BodyMesh[], pickBodies?: BodyMesh[], colors?: (string | undefined)[], matrices?: THREE.Matrix4[]) {
  app.bodyColors = colors ?? [];
  app.surfaceBodies = new Set(bodies.flatMap((b, i) => (b.surface ? [i] : [])));
  app.highlighted = new Set([...app.highlighted].filter((i) => i < bodies.length));
  const sharedPick = app.pickViews === app.bodies;
  app.disposeViews(app.bodies);
  if (!sharedPick) app.disposeViews(app.pickViews);
  app.model.clear();
  // assembly instances (placed by matrices) share geometry per BodyMesh
  const share = app.shareGeometry && !!matrices && !pickBodies;
  app.bodies = bodies.map((data, bi) => {
    const v = app.buildView(data, bi, false, share);
    app.placeView(v, matrices?.[bi]);
    app.model.add(v.mesh, v.back, v.edges, v.hidden);
    return v;
  });
  if (pickBodies) {
    app.pickViews = pickBodies.map((data, bi) => {
      const v = app.buildView(data, bi, true);
      app.model.add(v.mesh, v.edges);
      return v;
    });
  } else app.pickViews = app.bodies;
  // drop shared geometries no longer shown
  const used = new Set(app.bodies.filter((b) => b.shared).map((b) => b.data));
  for (const [d, s] of app.geomCache)
    if (!used.has(d)) {
      s.geom.dispose();
      s.edges.dispose();
      app.geomCache.delete(d);
    }
  app.proxied = new Set([...app.proxied].filter((i) => i < app.bodies.length));
  app.bodyOn = [];
  app.unbatched.clear();
  app.bodyOpacity = new Map([...app.bodyOpacity].filter(([i]) => i < app.bodies.length));
  app.applyStyle();
  app.applyClip();
  app.hover = null;
  app.refreshHighlights();
  if (app.realistic) app.updateRealism();
}

/** Zebra stripes on all bodies (on) or the normal materials (off). */
export function setZebra(app: Viewport, on: boolean) {
  app.zebra = on;
  app.bodies.forEach((b, i) => (b.mesh.material = app.materialFor(i)));
  app.markBatches();
}

export function setMaterialColor(app: Viewport, color: string) {
  app.material.color.set(color);
  app.invalidate();
}

/** Bodies' visibility (hidden assembly components). */
export function setBodyVisible(app: Viewport, i: number, on: boolean) {
  const b = app.bodies[i];
  if (!b) return;
  const px = app.proxied.has(i);
  b.mesh.visible = on && !px && app.style !== "wireframe";
  b.edges.visible = on && !px && app.style !== "shaded";
  if (app.bodyOn[i] !== on) {
    app.bodyOn[i] = on;
    app.markBatches();
    app.capsDirty = true;
    if (app.xray || app.bodyOpacity.has(i)) app.applyTransparency();
  }
}

export function setStyle(app: Viewport, s: VisualStyle) {
  app.style = s;
  app.applyStyle();
}

export function applyStyle(app: Viewport) {
  app.bodies.forEach((b, i) => {
    const px = app.proxied.has(i);
    b.mesh.visible = !px && app.style !== "wireframe";
    b.edges.visible = !px && app.style !== "shaded";
    b.hidden.visible = !px && (app.style === "hiddenEdges" || app.style === "wireframe");
  });
  app.edgeCullState = "";
  app.hiddenMaterial.depthTest = false;
  app.hiddenMaterial.opacity = app.style === "wireframe" ? 0.9 : 0.5;
  app.pickVersion++;
  app.capsDirty = true;
  app.applyTransparency();
  app.markBatches();
}

export function faceGeometry(app: Viewport, bi: number, fi: number): THREE.BufferGeometry | null {
  const b = app.pickViews[bi];
  if (!b) return null;
  let g = b.faceGeoms.get(fi);
  if (!g) {
    const s = b.data.faceRanges[fi * 2], n = b.data.faceRanges[fi * 2 + 1];
    g = new THREE.BufferGeometry();
    g.setAttribute("position", b.mesh.geometry.getAttribute("position"));
    g.setAttribute("normal", b.mesh.geometry.getAttribute("normal"));
    g.setIndex(new THREE.BufferAttribute(b.data.indices.slice(s, s + n), 1));
    b.faceGeoms.set(fi, g);
  }
  return g;
}

export function edgeGeometry(app: Viewport, bi: number, ei: number): THREE.BufferGeometry | null {
  const b = app.pickViews[bi];
  if (!b) return null;
  let g = b.edgeGeoms.get(ei);
  if (!g) {
    const s = b.data.edgeRanges[ei * 2], n = b.data.edgeRanges[ei * 2 + 1];
    g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(b.data.edgePositions.slice(s * 3, (s + n) * 3), 3));
    b.edgeGeoms.set(ei, g);
  }
  return g;
}
