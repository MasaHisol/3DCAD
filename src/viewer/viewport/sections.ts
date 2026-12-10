import * as THREE from "three";
import type { TransparentItem } from "../render/oit";
import { keptByPlanes, sectionPlanes as sectionPlanesOf, type SectionState } from "../section";
import { SURFACE_COLOR } from "./bodies";
import { OFFSCREEN } from "./batches";
import type { Viewport } from "../viewport";

// Viewport section planes (clipping, caps) and transparency (X-ray, per-body opacity, OIT).

/** Single section plane (stage 1 API: back faces shown inside, no caps). */
export function setSection(app: Viewport, plane: THREE.Plane | null) {
  app.setSections(plane ? [plane] : [], { caps: false });
}

/**
 * Section planes (up to three; material kept where all distances are ≥ 0)
 * with optional filled, hatched caps.
 */
export function setSections(app: Viewport, planes: THREE.Plane[], opts: { caps?: boolean; hatch?: boolean } = {}) {
  app.clipPlanes = planes;
  if (opts.caps !== undefined) app.sectionCaps = opts.caps;
  if (opts.hatch !== undefined) app.sectionHatch = opts.hatch;
  app.applyClip();
}

export function applyClip(app: Viewport) {
  const planes = app.clipPlanes;
  if ("clippingPlanes" in app.clipGroup) (app.clipGroup as THREE.Group & { clippingPlanes: THREE.Plane[] }).clippingPlanes = planes;
  app.material.clippingPlanes = planes;
  for (const m of app.colorMats.values()) m.clippingPlanes = planes;
  for (const m of app.surfaceMats.values()) m.clippingPlanes = planes;
  app.backMaterial.clippingPlanes = planes;
  app.edgeMaterial.clippingPlanes = planes;
  app.hiddenMaterial.clippingPlanes = planes;
  app.resultMaterial.clippingPlanes = planes;
  const back = planes.length > 0 && !app.sectionCaps;
  for (const b of app.bodies) b.back.visible = back;
  app.capsDirty = true;
  app.pickVersion++;
  app.applyTransparency();
  app.refreshHighlights();
  app.refreshTags();
  app.invalidate();
}

/** Current section planes (copies), for saved views. */
export function sectionPlanes(app: Viewport): THREE.Plane[] {
  return app.clipPlanes.map((p) => p.clone());
}

/** Restores section planes (saved views); keeps the current caps / hatch settings. */
export function setSectionPlanes(app: Viewport, planes: THREE.Plane[]) {
  app.setSections(planes);
}

/** Section planes from the X / Y / Z section state (on/off, offset, flip, caps, hatch). */
export function setSectionState(app: Viewport, s: SectionState) {
  app.setSections(sectionPlanesOf(s), { caps: s.caps, hatch: s.hatch });
}

/** Whether a world point is kept by the section planes. */
export function keptBySection(app: Viewport, p: THREE.Vector3): boolean {
  return keptByPlanes(app.clipPlanes, p);
}

export function rebuildCaps(app: Viewport) {
  app.capsDirty = false;
  if (!app.sectionCaps || !app.clipPlanes.length) {
    app.caps.clear();
    return;
  }
  app.model.updateMatrixWorld(true);
  const items = app.bodies.flatMap((b, i) =>
    app.bodyOn[i] === false || app.proxied.has(i) || app.surfaceBodies.has(i) ? [] : [{ mesh: b.mesh, pattern: app.sectionPatternOf?.(i) ?? i, color: app.bodyColors[i] }],
  );
  app.caps.update(app.clipPlanes, items, app.modelBounds(), app.sectionHatch);
}

/** X-ray: every body drawn transparent with order-independent blending. */
export function setXRay(app: Viewport, on: boolean, opacity = app.xrayOpacity) {
  app.xray = on;
  app.xrayOpacity = opacity;
  app.applyTransparency();
}

/** Per-body opacity (null = opaque again). */
export function setBodyOpacity(app: Viewport, i: number, opacity: number | null) {
  if (opacity === null || opacity >= 1) app.bodyOpacity.delete(i);
  else app.bodyOpacity.set(i, Math.max(0.02, opacity));
  app.applyTransparency();
}

/** Sets all body opacities at once (index -> 0..1; missing = opaque), drawn with the transparency pass. */
export function setBodyOpacities(app: Viewport, op: (number | undefined)[]) {
  app.bodyOpacity = new Map(op.flatMap((o, i) => (o !== undefined && o < 1 ? [[i, Math.max(0.02, o)] as [number, number]] : [])));
  app.bodies.forEach((b, i) => {
    const o = op[i];
    // edges of see-through bodies would clutter the view: fade them out with the body
    b.edges.visible = (o === undefined || o >= 0.5) && b.mesh.visible !== false && app.style !== "shaded" && !app.proxied.has(i) && app.bodyOn[i] !== false;
  });
  app.applyTransparency();
}

export function applyTransparency(app: Viewport) {
  if (!app.transparency) return;
  const items: TransparentItem[] = [];
  const set = new Set<number>();
  app.model.updateMatrixWorld(true);
  if (app.style !== "wireframe")
    app.bodies.forEach((b, i) => {
      const op = app.xray ? Math.min(app.xrayOpacity, app.bodyOpacity.get(i) ?? 1) : app.bodyOpacity.get(i);
      if (op === undefined || app.bodyOn[i] === false || app.proxied.has(i)) return;
      set.add(i);
      items.push({ mesh: b.mesh, color: app.bodyColors[i] ?? (app.surfaceBodies.has(i) ? SURFACE_COLOR : `#${app.material.color.getHexString()}`), opacity: op });
    });
  const changed = set.size !== app.transparentBodies.size || [...set].some((i) => !app.transparentBodies.has(i));
  app.transparentBodies = set;
  app.transparency.setItems(items, app.clipPlanes);
  if (changed) app.markBatches(false);
  app.hideTransparentMeshes();
  app.invalidate();
}

/** Transparent bodies are drawn by the transparency pass, not by the main render. */
export function hideTransparentMeshes(app: Viewport) {
  const L = OFFSCREEN;
  app.bodies.forEach((b, i) => {
    const t = app.transparentBodies.has(i);
    if (t) {
      b.mesh.layers.set(L);
      b.back.layers.set(L);
    } else if (b.back.layers.mask !== 1) b.back.layers.set(0);
  });
}

export function renderOIT(app: Viewport): { calls: number; triangles: number } {
  const cam = app.camera;
  const opaque = app.bodies.flatMap((b, i) => (!app.transparentBodies.has(i) && b.mesh.visible && app.bodyOn[i] !== false && !app.proxied.has(i) ? [b.mesh] : []));
  const box = app.modelBounds();
  let range: [number, number] = [0, 1];
  if (!box.isEmpty()) {
    const s = box.getBoundingSphere(new THREE.Sphere());
    const camPos = cam.getWorldPosition(new THREE.Vector3());
    const dir = cam.getWorldDirection(new THREE.Vector3());
    const d = s.center.clone().sub(camPos).dot(dir);
    range = [d - s.radius, d + s.radius];
  }
  return app.transparency.render(cam, opaque, range);
}
