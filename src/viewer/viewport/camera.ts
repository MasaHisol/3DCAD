import * as THREE from "three";
import type { PlaneDef, Vec3 } from "../../core/types";
import { noteInteraction } from "./interaction";
import type { Viewport, ViewState } from "../viewport";

// Viewport camera and navigation: mouse handling, zoom / pan / orbit, standard views and fitting.

/** Orientation looking from direction `dir` (eye = target + dir). */
export function quatFor(dir: Vec3, upHint?: Vec3): THREE.Quaternion {
  const z = new THREE.Vector3(...dir).normalize();
  let up = upHint ? new THREE.Vector3(...upHint) : new THREE.Vector3(0, 1, 0);
  if (Math.abs(z.dot(up)) > 0.999) up = new THREE.Vector3(0, 0, z.y > 0 ? -1 : 1);
  const x = new THREE.Vector3().crossVectors(up, z).normalize();
  const y = new THREE.Vector3().crossVectors(z, x);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
}
export function updateCamera(app: Viewport) {
  const v = app.view;
  const dir = new THREE.Vector3(0, 0, 1).applyQuaternion(v.quat);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(v.quat);
  const a = app.aspect;
  const o = app.ortho;
  o.left = (-v.height * a) / 2;
  o.right = (v.height * a) / 2;
  o.top = v.height / 2;
  o.bottom = -v.height / 2;
  const far = Math.max(5000, v.height * 50);
  o.near = -far;
  o.far = far;
  o.position.copy(v.target).addScaledVector(dir, far * 0.25);
  o.up.copy(up);
  o.lookAt(v.target);
  o.updateProjectionMatrix();
  const p = app.persp;
  p.aspect = a;
  const dist = v.height / 2 / Math.tan(THREE.MathUtils.degToRad(p.fov / 2));
  p.position.copy(v.target).addScaledVector(dir, dist);
  p.near = Math.max(0.01, dist / 1000);
  p.far = dist * 100 + 1e4;
  p.up.copy(up);
  p.lookAt(v.target);
  p.updateProjectionMatrix();
  app.camera = app.perspective ? p : o;
  app.camera.updateMatrixWorld();
  app.hiddenMaterial.dashSize = app.pixelSize * 5;
  app.hiddenMaterial.gapSize = app.pixelSize * 4;
  app.invalidate();
  app.onViewChange?.();
  for (const f of app.viewListeners) f();
}

export function onPointerDown(app: Viewport, e: PointerEvent) {
  app.renderer.domElement.setPointerCapture(e.pointerId);
  const orbitKey = app.keysDown.has("F4");
  const panKey = app.keysDown.has("F2");
  const zoomKey = app.keysDown.has("F3");
  let mode: "orbit" | "pan" | "zoom" | null = null;
  const p = app.navPreset;
  if (e.button === 1) {
    if (p === "solidworks") mode = e.ctrlKey ? "pan" : e.shiftKey ? "zoom" : "orbit";
    else if (p === "creo") mode = e.shiftKey ? "pan" : e.ctrlKey ? "zoom" : "orbit";
    else mode = e.shiftKey ? "orbit" : "pan"; // Inventor / Fusion 360 / Onshape
  } else if (e.button === 2 && p === "onshape") mode = e.ctrlKey ? "pan" : "orbit";
  else if (e.button === 0 && (orbitKey || e.altKey || app.navMode === "orbit")) mode = "orbit";
  else if (e.button === 0 && (panKey || app.navMode === "pan")) mode = "pan";
  else if (e.button === 0 && (zoomKey || app.navMode === "zoom")) mode = "zoom";
  else if (e.button === 2 && e.shiftKey) mode = "orbit";
  if (mode) {
    const pivot = mode === "orbit" ? (app.surfacePoint(e) ?? app.view.target.clone()) : app.view.target.clone();
    app.drag = { mode, x: e.clientX, y: e.clientY, pivot, button: e.button, moved: false, down: e };
    app.renderer.domElement.style.cursor = mode === "orbit" ? "grabbing" : mode === "pan" ? "move" : "ns-resize";
    app.anim = null;
    return;
  }
  app.tool?.onPointerDown?.(e, app);
}

export function onPointerMove(app: Viewport, e: PointerEvent) {
  if (app.drag) {
    const dx = e.clientX - app.drag.x, dy = e.clientY - app.drag.y;
    if (!app.drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    app.drag.moved = true;
    noteInteraction(app);
    app.drag.x = e.clientX;
    app.drag.y = e.clientY;
    if (app.drag.mode === "orbit") app.orbit(dx, dy, app.drag.pivot);
    else if (app.drag.mode === "pan") app.pan(dx, dy);
    else app.zoomBy(Math.exp(dy * 0.01));
    return;
  }
  const w = app.surfacePoint(e);
  app.onCursorWorld?.(w ? (w.toArray() as Vec3) : null);
  app.tool?.onPointerMove?.(e, app);
}

export function onPointerUp(app: Viewport, e: PointerEvent) {
  if (app.drag) {
    const d = app.drag;
    app.drag = null;
    app.renderer.domElement.style.cursor = app.tool?.cursor ?? "";
    // a right click without dragging still opens the menu (Onshape style)
    if (!d.moved && d.button === 2) app.tool?.onContextMenu?.(e, app);
    // a left click without dragging still selects, even while an orbit / pan / zoom mode
    // (navigation bar, F2-F4, Alt) is on: only a drag navigates
    if (!d.moved && d.button === 0) {
      app.tool?.onPointerDown?.(d.down, app);
      app.tool?.onPointerUp?.(e, app);
    }
    return;
  }
  if (e.button === 2) {
    if (app.tool?.onContextMenu?.(e, app)) return;
  }
  app.tool?.onPointerUp?.(e, app);
}

export function onWheel(app: Viewport, e: WheelEvent) {
  e.preventDefault();
  app.anim = null;
  noteInteraction(app);
  const f = Math.exp((e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0012 * (app.invertWheel ? -1 : 1));
  app.zoomBy(f, e);
}

export function zoomBy(app: Viewport, f: number, at?: { clientX: number; clientY: number }) {
  const v = app.view;
  const newH = THREE.MathUtils.clamp(v.height * f, 1e-3, 1e6);
  if (at) {
    // keep the point under the cursor fixed
    const n = app.ndc(at);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(v.quat);
    const a = app.aspect;
    const k = v.height - newH;
    v.target.addScaledVector(right, (n.x * k * a) / 2).addScaledVector(up, (n.y * k) / 2);
  }
  v.height = newH;
  app.updateCamera();
}

export function pan(app: Viewport, dx: number, dy: number) {
  const v = app.view;
  const ps = app.pixelSize;
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quat);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(v.quat);
  v.target.addScaledVector(right, -dx * ps).addScaledVector(up, dy * ps);
  app.updateCamera();
}

export function orbit(app: Viewport, dx: number, dy: number, pivot: THREE.Vector3) {
  const v = app.view;
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(v.quat);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(v.quat);
  const q = new THREE.Quaternion()
    .setFromAxisAngle(up, -dx * 0.008)
    .multiply(new THREE.Quaternion().setFromAxisAngle(right, -dy * 0.008));
  v.quat.premultiply(q).normalize();
  v.target.sub(pivot).applyQuaternion(q).add(pivot);
  app.updateCamera();
}

export function animateTo(app: Viewport, to: ViewState, dur = 380) {
  app.anim = {
    from: { target: app.view.target.clone(), quat: app.view.quat.clone(), height: app.view.height },
    to,
    t0: performance.now(),
    dur,
  };
}

export function setStandardView(app: Viewport, dir: Vec3, animate = true, upHint?: Vec3) {
  const to: ViewState = { target: app.view.target.clone(), quat: quatFor(dir, upHint), height: app.view.height };
  const fitted = app.fitState(to.quat);
  if (fitted) {
    to.target.copy(fitted.target);
    to.height = fitted.height;
  }
  if (animate) app.animateTo(to);
  else {
    app.view = to;
    app.updateCamera();
  }
}

/** Look straight at a plane (Inventor "Look At"). */
export function lookAtPlane(app: Viewport, p: PlaneDef, animate = true) {
  const z = new THREE.Vector3(...p.normal);
  const x = new THREE.Vector3(...p.xDir);
  const y = new THREE.Vector3().crossVectors(z, x);
  const quat = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  const fitted = app.fitState(quat);
  const to: ViewState = { target: fitted?.target ?? new THREE.Vector3(...p.origin), quat, height: fitted?.height ?? app.view.height };
  if (animate) app.animateTo(to);
  else {
    app.view = to;
    app.updateCamera();
  }
}

export function fitState(app: Viewport, quat = app.view.quat): { target: THREE.Vector3; height: number } | null {
  const box = app.modelBounds();
  if (box.isEmpty()) return { target: new THREE.Vector3(), height: 160 };
  // fit the box projected onto the view plane
  const inv = quat.clone().invert();
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 8; i++)
    pts.push(new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyQuaternion(inv));
  const lo = new THREE.Vector3(Infinity, Infinity, Infinity), hi = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  pts.forEach((p) => (lo.min(p), hi.max(p)));
  const c = lo.clone().add(hi).multiplyScalar(0.5).applyQuaternion(quat);
  const h = Math.max(hi.y - lo.y, (hi.x - lo.x) / app.aspect) * 1.35;
  // never zoom in so far that a sketch has no room to grow
  return { target: c, height: Math.max(h, 60) };
}

export function fitAll(app: Viewport, animate = true) {
  const f = app.fitState();
  if (!f) return;
  const to = { target: f.target, quat: app.view.quat.clone(), height: f.height };
  if (animate) app.animateTo(to);
  else {
    app.view = to;
    app.updateCamera();
  }
}

export function setPerspective(app: Viewport, on: boolean) {
  app.perspective = on;
  app.updateCamera();
}

/** Screen position (CSS pixels, page coordinates) of a world point. */
export function worldToScreen(app: Viewport, p: Vec3): { x: number; y: number } {
  const v = new THREE.Vector3(...p).project(app.camera);
  const r = app.renderer.domElement.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}

export function modelBounds(app: Viewport): THREE.Box3 {
  const box = new THREE.Box3();
  for (const b of app.bodies) box.expandByObject(b.mesh);
  for (const r of app.refModels) if (r.visible) box.expandByObject(r.object);
  app.sketchLayer.traverse((o) => {
    if ((o as THREE.Line).isLine && o.visible) box.expandByObject(o);
  });
  return box;
}

/** Project a world point to client pixel coordinates. */
export function toScreen(app: Viewport, p: THREE.Vector3): { x: number; y: number } {
  const v = p.clone().project(app.camera);
  const r = app.renderer.domElement.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
}
