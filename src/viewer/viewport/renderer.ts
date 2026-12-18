import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GpuPicker } from "../render/gpuPick";
import { noteInteraction } from "./interaction";
import { TransparencyPass } from "../render/oit";
import { backendPref, chooseBackend, installWebGPUShims, type BackendInfo, type BackendPref } from "../render/backend";
import type { Viewport } from "../viewport";

// Viewport renderer: WebGL / WebGPU backends, frame loop, view triad, realistic mode and image capture.

export function createWebGL(app: Viewport): THREE.WebGLRenderer {
  // stencil: section caps
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, stencil: true });
  app.configureRenderer(r);
  return r;
}

export function configureRenderer(app: Viewport, r: THREE.WebGLRenderer) {
  r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  r.localClippingEnabled = true;
  r.toneMapping = THREE.NeutralToneMapping;
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.autoClear = false;
  r.domElement.classList.add("vp-canvas");
}

export function environmentFor(app: Viewport, r: THREE.WebGLRenderer, PM: typeof THREE.PMREMGenerator = THREE.PMREMGenerator): THREE.Texture {
  const pmrem = new PM(r);
  const t = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  return t;
}

export function bindCanvas(app: Viewport, c: HTMLCanvasElement) {
  c.addEventListener("pointerdown", (e) => app.onPointerDown(e));
  c.addEventListener("pointermove", (e) => app.onPointerMove(e));
  c.addEventListener("pointerup", (e) => app.onPointerUp(e));
  c.addEventListener("pointerleave", () => {
    app.setHover(null);
    app.onCursorWorld?.(null);
  });
  c.addEventListener("wheel", (e) => app.onWheel(e), { passive: false });
  c.addEventListener("dblclick", (e) => app.tool?.onDblClick?.(e, app));
  c.addEventListener("contextmenu", (e) => e.preventDefault());
  c.addEventListener("auxclick", (e) => e.preventDefault());
}

/** Replaces the renderer (backend switch): canvas, events, environment, GPU helpers. */
export function installRenderer(app: Viewport, r: THREE.WebGLRenderer, kind: "webgl" | "webgpu", env: THREE.Texture) {
  const old = app.renderer;
  const style = old.domElement.style.cssText;
  app.renderer = r;
  r.domElement.style.cssText = style;
  old.domElement.replaceWith(r.domElement);
  app.bindCanvas(r.domElement);
  const oldEnv = app.scene.environment;
  app.scene.environment = env;
  oldEnv?.dispose();
  app.gpuPicker?.dispose();
  app.gpuPicker = kind === "webgl" ? new GpuPicker(r) : null;
  app.clipGroup.remove(app.transparency.sortedGroup);
  app.transparency.dispose();
  app.transparency = new TransparencyPass(r, kind);
  // clipping per group (WebGPU) or per material (WebGL)
  const g = kind === "webgpu" && app.ClippingGroup ? new app.ClippingGroup() : new THREE.Group();
  g.add(...app.clipGroup.children, app.transparency.sortedGroup);
  app.scene.remove(app.clipGroup);
  app.scene.add(g);
  app.clipGroup = g;
  app.caps.makeClipGroup = kind === "webgpu" && app.ClippingGroup ? app.clipGroupFactory(app.ClippingGroup) : null;
  app.applyTransparency();
  if (app.zebra) app.setZebra(true);
  try {
    // no forceContextLoss(): losing a WebGL context can reset the GPU
    // process channel and take the new WebGPU device down with it
    old.dispose();
  } catch {
    /* already gone */
  }
  app.resize();
  app.capsDirty = true;
  app.pickVersion++;
  app.markBatches();
}

/**
 * Chooses the render backend (preference "auto" | "webgpu" | "webgl"):
 * WebGPU when an adapter / device is available and the renderer initialises,
 * otherwise (or when the GPU device is lost later) WebGL.
 */
export async function initBackend(app: Viewport, pref: BackendPref = backendPref()): Promise<BackendInfo> {
  return (app.backendReady = app.initBackendNow(pref));
}

export async function initBackendNow(app: Viewport, pref: BackendPref): Promise<BackendInfo> {
  const choice = await chooseBackend(pref);
  if (choice.kind === "webgpu") {
    try {
      await app.switchToWebGPU();
      app.backend = choice;
    } catch (e) {
      if (app.backend.kind === "webgpu") app.fallbackToWebGL("");
      app.backend = { kind: "webgl", reason: `WebGL に自動切替 (WebGPU の初期化に失敗: ${e instanceof Error ? e.message : String(e)})` };
    }
  } else if (app.backend.kind === "webgpu") app.fallbackToWebGL(choice.reason);
  else app.backend = choice;
  app.onBackendChange?.(app.backend);
  return app.backend;
}

export async function switchToWebGPU(app: Viewport) {
  installWebGPUShims();
  const W = await import("three/webgpu");
  const r = new W.WebGPURenderer({ antialias: true, alpha: true, stencil: true });
  await r.init();
  const be = r.backend as unknown as { isWebGPUBackend?: boolean; device?: { lost?: Promise<{ message?: string }>; addEventListener?(t: string, f: (e: { error?: { message?: string } }) => void): void } };
  if (!be.isWebGPUBackend) {
    r.dispose();
    throw new Error("WebGPU バックエンドを使用できません");
  }
  const gr = r as unknown as THREE.WebGLRenderer;
  app.ClippingGroup = W.ClippingGroup as unknown as new () => THREE.Group & { clippingPlanes: THREE.Plane[] };
  app.configureRenderer(gr);
  const env = app.environmentFor(gr, W.PMREMGenerator as unknown as typeof THREE.PMREMGenerator);
  app.backend = { kind: "webgpu", reason: "WebGPU" };
  app.installRenderer(gr, "webgpu", env);
  // a lost device (driver reset, GPU process crash) falls back to WebGL
  void be.device?.lost?.then((info) => {
    if (app.renderer === gr) {
      app.fallbackToWebGL(`GPU デバイスが失われました${info?.message ? `: ${info.message}` : ""}`);
      app.onBackendChange?.(app.backend);
    }
  });
  // repeated validation errors (unsupported material / driver bug): back to WebGL
  let errors = 0;
  be.device?.addEventListener?.("uncapturederror", (ev) => {
    if (app.renderer === gr && ++errors === 3) {
      app.fallbackToWebGL(`WebGPU のエラー: ${ev.error?.message ?? ""}`.slice(0, 200));
      app.onBackendChange?.(app.backend);
    }
  });
  // one frame now: errors surface here, not in the render loop
  app.needsRender = true;
  app.tick(performance.now());
}

export function clipGroupFactory(app: Viewport, C: new () => THREE.Group & { clippingPlanes: THREE.Plane[] }) {
  return (planes: THREE.Plane[]) => {
    const g = new C();
    g.clippingPlanes = planes;
    return g;
  };
}

/** Back to WebGL (WebGPU unavailable, failed or lost). */
export function fallbackToWebGL(app: Viewport, reason: string) {
  const r = app.createWebGL();
  app.installRenderer(r, "webgl", app.environmentFor(r));
  app.backend = { kind: "webgl", reason: reason ? `WebGL に自動切替 (${reason})` : "WebGL" };
}

export function resize(app: Viewport) {
  const w = app.el.clientWidth, h = app.el.clientHeight;
  if (!w || !h) return;
  app.elW = w;
  app.elH = h;
  app.renderer.setSize(w, h, false);
  app.renderer.domElement.style.width = w + "px";
  app.renderer.domElement.style.height = h + "px";
  app.labels.setSize(w, h);
  app.updateCamera();
}

export function tick(app: Viewport, t: number) {
  if (app.anim) {
    noteInteraction(app);
    const k = Math.min(1, (t - app.anim.t0) / app.anim.dur);
    const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    const { from, to } = app.anim;
    app.view.target.lerpVectors(from.target, to.target, e);
    app.view.quat.slerpQuaternions(from.quat, to.quat, e);
    app.view.height = from.height + (to.height - from.height) * e;
    app.updateCamera();
    if (k >= 1) app.anim = null;
  }
  if (!app.needsRender) return;
  app.needsRender = false;
  app.cullEdges();
  if (app.meshBatchDirty || app.edgeBatchDirty) app.rebuildBatches();
  app.updateLod();
  if (app.capsDirty) app.rebuildCaps();
  app.transparency.prepare();
  const r = app.renderer;
  r.setScissorTest(false);
  r.clear();
  r.render(app.scene, app.camera);
  let calls = r.info.render.calls, triangles = r.info.render.triangles;
  if (app.transparency.active && app.transparency.mode === "oit") {
    const o = app.renderOIT();
    calls += o.calls;
    triangles += o.triangles;
  }
  app.frameInfo = { calls, triangles };
  if (app.capturing) return;
  // axis triad (bottom-left)
  const s = 90 * r.getPixelRatio();
  const size = r.getDrawingBufferSize(new THREE.Vector2());
  r.clearDepth();
  r.setScissorTest(true);
  // WebGPU viewports count from the top
  const ty = app.backend.kind === "webgpu" ? size.y / r.getPixelRatio() - s : 0;
  r.setScissor(0, ty, s, s);
  r.setViewport(0, ty, s, s);
  app.triadCam.quaternion.copy(app.view.quat);
  app.triadCam.position.set(0, 0, 5).applyQuaternion(app.view.quat);
  app.triadCam.updateMatrixWorld();
  r.render(app.triadScene, app.triadCam);
  r.setScissorTest(false);
  r.setViewport(0, 0, size.x / r.getPixelRatio(), size.y / r.getPixelRatio());
  app.labels.render(app.scene, app.camera);
}

export function buildTriad(app: Viewport) {
  const mk = (dir: THREE.Vector3, color: string, label: string) => {
    const g = new THREE.Group();
    const arrow = new THREE.ArrowHelper(dir, new THREE.Vector3(), 1.1, color, 0.3, 0.16);
    g.add(arrow);
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = color;
    ctx.font = "bold 44px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 32, 34);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false }));
    sp.position.copy(dir.clone().multiplyScalar(1.38));
    sp.scale.setScalar(0.5);
    g.add(sp);
    app.triadScene.add(g);
  };
  mk(new THREE.Vector3(1, 0, 0), "#e5484d", "X");
  mk(new THREE.Vector3(0, 1, 0), "#30a46c", "Y");
  mk(new THREE.Vector3(0, 0, 1), "#3e63dd", "Z");
}

/** Studio rendering: shadows on a ground plane, stronger reflections, metal / plastic look. */
export function setRealistic(app: Viewport, on: boolean, metal = app.realMetal) {
  app.realistic = on;
  app.realMetal = metal;
  const r = app.renderer;
  r.shadowMap.enabled = on;
  r.shadowMap.type = THREE.PCFSoftShadowMap;
  app.scene.environmentIntensity = on ? 1.0 : 0.45;
  for (const m of [app.material, ...app.colorMats.values()]) {
    m.metalness = on ? (metal ? 0.85 : 0.05) : 0.08;
    m.roughness = on ? (metal ? 0.42 : 0.4) : 0.48;
    m.needsUpdate = true;
  }
  app.updateRealism();
}

export function updateRealism(app: Viewport) {
  if (app.ground) {
    app.scene.remove(app.ground);
    app.ground.geometry.dispose();
    app.ground = null;
  }
  app.scene.remove(app.sun, app.sun.target);
  // bodies only cast: self shadowing on coarse tessellation shows acne
  for (const b of app.bodies) b.mesh.castShadow = app.realistic;
  for (const b of app.batches) b.mesh.castShadow = b.coarse.castShadow = b.box.castShadow = app.realistic;
  if (app.realistic) {
    const box = app.modelBounds();
    if (!box.isEmpty()) {
      const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length() || 100;
      const g = new THREE.Mesh(new THREE.PlaneGeometry(size * 6, size * 6), new THREE.ShadowMaterial({ opacity: 0.22 }));
      g.rotation.x = -Math.PI / 2;
      g.position.set(c.x, box.min.y - size * 0.002, c.z);
      g.receiveShadow = true;
      app.ground = g;
      app.scene.add(g);
      app.sun.position.set(c.x + size * 0.6, c.y + size * 1.4, c.z + size * 0.8);
      app.sun.target.position.copy(c);
      app.sun.castShadow = true;
      app.sun.shadow.mapSize.set(2048, 2048);
      const sc = app.sun.shadow.camera;
      sc.left = sc.bottom = -size;
      sc.right = sc.top = size;
      sc.near = 0.1;
      sc.far = size * 5;
      sc.updateProjectionMatrix();
      app.sun.shadow.bias = -0.0002;
      app.sun.shadow.normalBias = size * 0.004;
      app.sun.shadow.radius = 4;
      app.scene.add(app.sun, app.sun.target);
    }
  }
  app.invalidate();
}

/** PNG of the current view at `scale` × screen resolution (no triad / labels). */
export function capture(app: Viewport, scale = 2): string {
  const r = app.renderer;
  const pr = r.getPixelRatio();
  r.setPixelRatio(pr * scale);
  app.capturing = true;
  app.needsRender = true;
  app.tick(performance.now());
  const url = r.domElement.toDataURL("image/png");
  app.capturing = false;
  r.setPixelRatio(pr);
  app.invalidate();
  return url;
}

export function screenshot(app: Viewport): string {
  app.needsRender = true;
  app.tick(performance.now());
  return app.renderer.domElement.toDataURL("image/png");
}
