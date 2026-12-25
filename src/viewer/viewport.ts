import type { InteractionLodOptions } from "./viewport/interaction";
import * as THREE from "three";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { BodyMesh, ThreadInfo } from "../kernel/protocol";
import type { PlaneDef, Vec3 } from "../core/types";
import { DEFAULT_LOD, type LodOptions } from "../assembly/largeAsm";
import { TriangleBVH } from "./bvh";
import { GpuPicker } from "./render/gpuPick";
import { TransparencyPass } from "./render/oit";
import { SectionCaps } from "./render/caps";
import { backendPref, type BackendInfo, type BackendPref } from "./render/backend";
import type { SectionState } from "./section";
import * as vpRenderer from "./viewport/renderer";
import * as vpBodies from "./viewport/bodies";
import * as vpBatches from "./viewport/batches";
import * as vpSections from "./viewport/sections";
import * as vpRefs from "./viewport/refs";
import * as vpPicking from "./viewport/picking";
import * as vpCamera from "./viewport/camera";
import { COLORS } from "./viewport/bodies";
export { SURFACE_COLOR } from "./viewport/bodies";
import { OFFSCREEN } from "./viewport/batches";
import { quatFor } from "./viewport/camera";
export { samePick } from "./viewport/picking";
export { planeMatrix } from "./viewport/refs";

export type PickKind = "face" | "edge" | "plane" | "axis" | "point" | "ref";

/** Display-only reference data (point clouds, IFC buildings, large meshes): drawn, measured, never modelled. */
export interface RefModel {
  id: string;
  name: string;
  kind: "points" | "mesh";
  object: THREE.Object3D;
  /** Points or triangles. */
  count: number;
  pointSize: number;
  /** Uniform colour; null = the file's own colours. */
  color: string | null;
  visible: boolean;
}

export interface Pick {
  kind: PickKind;
  body: number;
  index: number;
  point: Vec3;
  /** For origin / work geometry: an identifier such as "XY" or a feature id. */
  key?: string;
}

export type NavPreset = "inventor" | "fusion" | "solidworks" | "creo" | "onshape";

export const NAV_PRESETS: { id: NavPreset; label: string; help: string }[] = [
  { id: "inventor", label: "Inventor", help: "中ボタン: 画面移動 / Shift+中ボタン: オービット" },
  { id: "fusion", label: "Fusion 360", help: "中ボタン: 画面移動 / Shift+中ボタン: オービット" },
  { id: "solidworks", label: "SOLIDWORKS", help: "中ボタン: 回転 / Ctrl+中ボタン: 画面移動 / Shift+中ボタン: ズーム" },
  { id: "creo", label: "Creo", help: "中ボタン: 回転 / Shift+中ボタン: 画面移動 / Ctrl+中ボタン: ズーム" },
  { id: "onshape", label: "Onshape", help: "右ドラッグ: 回転 / 中ボタン・Ctrl+右ドラッグ: 画面移動" },
];

export type VisualStyle = "shadedEdges" | "shaded" | "wireframe" | "hiddenEdges";

export interface ViewState {
  target: THREE.Vector3;
  quat: THREE.Quaternion;
  height: number; // visible height (ortho) — also drives perspective distance
}

export interface ToolHandler {
  cursor?: string;
  onPointerDown?(e: PointerEvent, vp: Viewport): boolean | void;
  onPointerMove?(e: PointerEvent, vp: Viewport): void;
  onPointerUp?(e: PointerEvent, vp: Viewport): void;
  onDblClick?(e: MouseEvent, vp: Viewport): void;
  onContextMenu?(e: MouseEvent, vp: Viewport): boolean;
}

export interface BodyView {
  data: BodyMesh;
  /** Placement of the body (assembly components); identity when absent. */
  matrix?: THREE.Matrix4;
  mesh: THREE.Mesh;
  back: THREE.Mesh;
  edges: THREE.LineSegments;
  hidden: THREE.LineSegments;
  segEdge: Uint32Array;
  faceGeoms: Map<number, THREE.BufferGeometry>;
  edgeGeoms: Map<number, THREE.BufferGeometry>;
  /** Mesh / edge geometry is shared with other views of the same BodyMesh (assembly instances). */
  shared?: boolean;
}

/** GPU geometry shared by every view of one BodyMesh (e.g. all instances of a bolt). */
export interface SharedGeom {
  geom: THREE.BufferGeometry;
  edges: THREE.BufferGeometry;
  segEdge: Uint32Array;
}

interface RefGeom {
  key: string;
  kind: "plane" | "axis" | "point";
  object: THREE.Object3D;
  pickMesh: THREE.Object3D;
  plane?: PlaneDef;
  label: string;
}

export class Viewport {
  readonly el: HTMLElement;
  /**
   * The renderer: a WebGLRenderer, or a WebGPURenderer after initBackend()
   * chose WebGPU (it offers the same drawing API used here; WebGL-only paths
   * check `backend.kind`).
   */
  renderer: THREE.WebGLRenderer;
  /** Render backend in use and why (WebGPU / WebGL fallback). */
  backend: BackendInfo = { kind: "webgl", reason: "WebGL" };
  onBackendChange: ((b: BackendInfo) => void) | null = null;
  /** Called on every camera change (in addition to onViewChange). */
  readonly viewListeners = new Set<() => void>();
  readonly labels: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  readonly persp = new THREE.PerspectiveCamera(35, 1, 0.1, 1e6);
  camera: THREE.Camera = this.ortho;
  perspective = false;

  readonly model = new THREE.Group();
  readonly overlay = new THREE.Group();
  readonly sketchLayer = new THREE.Group();
  /** Cosmetic threads drawn as helices on their cylinders. */
  readonly threadLayer = new THREE.Group();
  readonly trailLayer = new THREE.Group();
  readonly refLayer = new THREE.Group();
  /** Reference data (point clouds, IFC, display-only meshes). */
  readonly refModelLayer = new THREE.Group();
  refModels: RefModel[] = [];
  readonly triadScene = new THREE.Scene();
  readonly triadCam = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, -10, 10);

  view: ViewState = { target: new THREE.Vector3(), quat: new THREE.Quaternion(), height: 200 };
  bodies: BodyView[] = [];
  refs: RefGeom[] = [];
  style: VisualStyle = "shadedEdges";
  material: THREE.MeshStandardMaterial;
  backMaterial: THREE.MeshBasicMaterial;
  edgeMaterial = new THREE.LineBasicMaterial({ color: COLORS.edge });
  hiddenMaterial = new THREE.LineDashedMaterial({ color: 0x6b7280, dashSize: 1.5, gapSize: 1.2, depthTest: false, transparent: true, opacity: 0.6 });
  /** Active section (clipping) planes; material is kept where every plane's distance is ≥ 0. */
  clipPlanes: THREE.Plane[] = [];
  /** First clipping plane (single-section API of stage 1). */
  get clipPlane(): THREE.Plane | null {
    return this.clipPlanes[0] ?? null;
  }
  /** Fill the cut faces of section planes (stencil caps) and hatch them. */
  sectionCaps = false;
  sectionHatch = true;
  /** Hatch pattern key per displayed body (part id / material); default: the body index. */
  sectionPatternOf: ((body: number) => number | string | undefined) | null = null;
  readonly caps = new SectionCaps();
  /**
   * Parent of the clipped content (bodies, batches, transparent proxies). With
   * WebGPU it is a ClippingGroup: that renderer clips per group, not per material.
   */
  clipGroup: THREE.Group = new THREE.Group();
  ClippingGroup: (new () => THREE.Group & { clippingPlanes: THREE.Plane[] }) | null = null;
  capsDirty = false;
  /** GPU ID-buffer picking (WebGL); falls back to the BVH ray test. */
  gpuPicking = true;
  gpuPicker: GpuPicker | null = null;
  pickVersion = 0;
  /** Transparency (X-ray / per-body opacity) with order-independent blending. */
  transparency!: TransparencyPass;
  xray = false;
  xrayOpacity = 0.28;
  /** Per-body opacity (index -> 0..1); absent = opaque. */
  bodyOpacity = new Map<number, number>();
  transparentBodies = new Set<number>();

  hover: Pick | null = null;
  selection: Pick[] = [];
  pickKinds = new Set<PickKind>(["face", "edge"]);
  pickFilter: ((p: Pick) => boolean) | null = null;
  tool: ToolHandler | null = null;
  navMode: "none" | "pan" | "zoom" | "orbit" = "none";
  onHoverChange: ((p: Pick | null) => void) | null = null;
  onViewChange: (() => void) | null = null;
  onCursorWorld: ((p: Vec3 | null) => void) | null = null;

  hoverObj = new THREE.Group();
  selectObj = new THREE.Group();
  tagObj = new THREE.Group();
  tags: { picks: Pick[]; color: string; opacity: number }[] = [];
  raycaster = (() => {
    const r = new THREE.Raycaster();
    r.layers.enable(OFFSCREEN); // batched bodies are still picked through their own meshes
    return r;
  })();
  needsRender = true;
  /** Viewport size in CSS pixels, cached by resize() (reading clientWidth in loops forces layouts). */
  elW = 1;
  elH = 1;
  /** Reduced quality while the camera moves (viewport/interaction.ts); null: off. */
  interactionLod: InteractionLodOptions | null = null;
  /** Camera animation in progress (animateTo); public so saved views can read the target state. */
  anim: { from: ViewState; to: ViewState; t0: number; dur: number } | null = null;
  drag: { mode: "orbit" | "pan" | "zoom"; x: number; y: number; pivot: THREE.Vector3; button: number; moved: boolean; down: PointerEvent } | null = null;
  /** Mouse mapping familiar from other CAD systems. */
  navPreset: NavPreset = "inventor";
  invertWheel = false;
  keysDown = new Set<string>();
  resizeObs: ResizeObserver;

  constructor(el: HTMLElement) {
    this.el = el;
    this.renderer = this.createWebGL();
    el.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.domElement.classList.add("vp-labels");
    el.appendChild(this.labels.domElement);

    this.scene.environment = this.environmentFor(this.renderer);
    this.scene.environmentIntensity = 0.45;
    this.gpuPicker = new GpuPicker(this.renderer);
    this.transparency = new TransparencyPass(this.renderer, "webgl");
    this.scene.add(new THREE.HemisphereLight(0xf4f7ff, 0x5c6470, 0.55));
    // camera-attached lights: key from upper left, soft fill from the right
    for (const cam of [this.ortho, this.persp]) {
      const key = new THREE.DirectionalLight(0xffffff, 1.9);
      key.position.set(-0.6, 0.9, 1);
      const fill = new THREE.DirectionalLight(0xdfe8ff, 0.5);
      fill.position.set(1, -0.2, 0.6);
      cam.add(key, key.target, fill, fill.target);
    }
    this.scene.add(this.ortho, this.persp);

    this.material = new THREE.MeshStandardMaterial({
      color: "#c9ced6",
      metalness: 0.08,
      roughness: 0.48,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
      side: THREE.FrontSide,
    });
    this.backMaterial = new THREE.MeshBasicMaterial({ color: "#e0a458", side: THREE.BackSide });

    this.clipGroup.add(this.model, this.transparency.sortedGroup);
    this.scene.add(this.clipGroup, this.threadLayer, this.trailLayer, this.refLayer, this.refModelLayer, this.sketchLayer, this.overlay, this.caps.group);
    this.overlay.add(this.tagObj, this.hoverObj, this.selectObj);
    this.buildTriad();
    this.setStandardView([1, 1, 1], false);

    this.bindCanvas(this.renderer.domElement);
    window.addEventListener("keydown", (e) => this.keysDown.add(e.key));
    window.addEventListener("keyup", (e) => this.keysDown.delete(e.key));
    window.addEventListener("blur", () => this.keysDown.clear());

    this.resizeObs = new ResizeObserver(() => this.resize());
    this.resizeObs.observe(el);
    this.resize();
    const loop = (t: number) => {
      this.tick(t);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ backends ---

  createWebGL(): THREE.WebGLRenderer { return vpRenderer.createWebGL(this); }

  configureRenderer(r: THREE.WebGLRenderer) { return vpRenderer.configureRenderer(this, r); }

  environmentFor(r: THREE.WebGLRenderer, PM: typeof THREE.PMREMGenerator = THREE.PMREMGenerator): THREE.Texture { return vpRenderer.environmentFor(this, r, PM); }

  bindCanvas(c: HTMLCanvasElement) { return vpRenderer.bindCanvas(this, c); }

  /** Replaces the renderer (backend switch): canvas, events, environment, GPU helpers. */
  installRenderer(r: THREE.WebGLRenderer, kind: "webgl" | "webgpu", env: THREE.Texture) { return vpRenderer.installRenderer(this, r, kind, env); }

  /** Resolves once initBackend() settled (tests / benchmarks). */
  backendReady: Promise<BackendInfo> = Promise.resolve(this.backend);

  /**
   * Chooses the render backend (preference "auto" | "webgpu" | "webgl"):
   * WebGPU when an adapter / device is available and the renderer initialises,
   * otherwise (or when the GPU device is lost later) WebGL.
   */
  initBackend(pref: BackendPref = backendPref()): Promise<BackendInfo> { return vpRenderer.initBackend(this, pref); }

  initBackendNow(pref: BackendPref): Promise<BackendInfo> { return vpRenderer.initBackendNow(this, pref); }

  switchToWebGPU() { return vpRenderer.switchToWebGPU(this); }

  clipGroupFactory(C: new () => THREE.Group & { clippingPlanes: THREE.Plane[] }) { return vpRenderer.clipGroupFactory(this, C); }

  /** Back to WebGL (WebGPU unavailable, failed or lost). */
  fallbackToWebGL(reason: string) { return vpRenderer.fallbackToWebGL(this, reason); }

  // ------------------------------------------------------------ rendering ---

  invalidate() {
    this.needsRender = true;
  }

  resize() { return vpRenderer.resize(this); }

  get aspect() {
    return Math.max(1e-3, this.elW / Math.max(1, this.elH));
  }

  /** World units per screen pixel at the target depth. */
  get pixelSize() {
    return this.view.height / Math.max(1, this.elH);
  }

  updateCamera() { return vpCamera.updateCamera(this); }

  tick(t: number) { return vpRenderer.tick(this, t); }

  buildTriad() { return vpRenderer.buildTriad(this); }

  // --------------------------------------------------------------- bodies ---

  /** Bodies used for picking (may differ from the displayed ones while editing a feature). */
  pickViews: BodyView[] = [];
  pickMaterial = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
  // pick-set edges are only raycast, never drawn
  pickEdgeMaterial = new THREE.LineBasicMaterial({ visible: false });

  colorMats = new Map<string, THREE.MeshStandardMaterial>();
  bodyColors: (string | undefined)[] = [];
  highlighted = new Set<number>();

  /** Indices of displayed bodies that are surface bodies (open shells). */
  surfaceBodies = new Set<number>();
  /** Zebra-stripe display (surface continuity check). */
  zebra = false;
  zebraMat: THREE.Material | null = null;
  zebraGpuMat: THREE.Material | null = null;
  surfaceMats = new Map<string, THREE.MeshStandardMaterial>();

  materialFor(bi: number): THREE.MeshStandardMaterial { return vpBodies.materialFor(this, bi); }

  /** Sets all body opacities at once (index -> 0..1; missing = opaque), drawn with the transparency pass. */
  setBodyOpacities(op: (number | undefined)[]) { return vpSections.setBodyOpacities(this, op); }

  overlays: THREE.Group | null = null;

  /** Extra see-through meshes drawn on top (e.g. interference volumes, world mm); empty clears. */
  setOverlayMeshes(list: { positions: Float32Array; indices: Uint32Array; color: string; opacity?: number }[]) { return vpBodies.setOverlayMeshes(this, list); }

  /** Number of overlay meshes shown (tests). */
  overlayCount(): number { return vpBodies.overlayCount(this); }

  /** Whether a body is shown (setBodyVisible). */
  isBodyOn(i: number): boolean { return vpBodies.isBodyOn(this, i); }

  /** Replaces the body colours (colour overrides of the view menu); undefined = default colour. */
  setBodyColors(colors: (string | undefined)[]) { return vpBodies.setBodyColors(this, colors); }

  /** Tint whole bodies (e.g. the selected assembly component). */
  setBodyHighlight(indices: Set<number>) { return vpBodies.setBodyHighlight(this, indices); }

  /** Shared geometries keyed by the BodyMesh object (assembly part cache bodies are reused per instance). */
  geomCache = new Map<BodyMesh, SharedGeom>();
  /** Share GPU geometry between instances (false = one geometry per body, for comparison). */
  shareGeometry = true;

  sharedGeom(data: BodyMesh): SharedGeom { return vpBodies.sharedGeom(this, data); }

  buildView(data: BodyMesh, bi: number, forPick: boolean, share = false): BodyView { return vpBodies.buildView(this, data, bi, forPick, share); }

  disposeViews(views: BodyView[]) { return vpBodies.disposeViews(this, views); }

  placeView(v: BodyView, m?: THREE.Matrix4) { return vpBodies.placeView(this, v, m); }

  /** Move one body (fast path while dragging assembly components). */
  setBodyMatrix(i: number, m: THREE.Matrix4) { return vpBodies.setBodyMatrix(this, i, m); }

  // ------------------------------------------------- large assemblies ---

  /** Bodies drawn as bounding-box proxies (lightweight display); their meshes stay pickable. */
  proxied = new Set<number>();
  /** Hide the edges of bodies smaller than this many pixels on screen (0 = off). */
  edgeCullPx = 0;
  edgeCullState = "";
  readonly proxyLayer = new THREE.Group();
  proxyMat = new THREE.MeshStandardMaterial({ color: "#ffffff", metalness: 0.05, roughness: 0.6, transparent: true, opacity: 0.55, depthWrite: false });
  proxyGeom = new THREE.BoxGeometry(1, 1, 1);

  /** Show the given bodies as proxies (their meshes and edges are hidden but still picked). */
  setBodyProxied(indices: Set<number>) { return vpBodies.setBodyProxied(this, indices); }

  /**
   * Bounding-box proxies (lightweight display / load placeholders) drawn as one
   * InstancedMesh. `matrix` maps the unit cube to the box (column-major).
   */
  setProxyBoxes(items: { matrix: number[]; color?: string }[]) { return vpBodies.setProxyBoxes(this, items); }

  /** Edges of small bodies are hidden when zoomed out (edgeCullPx > 0). */
  cullEdges() { return vpBodies.cullEdges(this); }

  /** Renderer statistics (geometries / textures in GPU memory, last frame draw calls / triangles). */
  stats() { return vpBodies.stats(this); }

  /** Draw calls / triangles of the last model render (excluding the axis triad). */
  frameInfo = { calls: 0, triangles: 0 };

  // ------------------------------------------- batching / LOD (instancing) ---

  /**
   * Draw repeated assembly bodies (same shared geometry and material) as one
   * InstancedMesh each, and merge their edges into a few spatial chunks.
   * The per-body meshes stay in the scene on a layer the camera does not draw,
   * so picking, highlighting and bounds keep working unchanged.
   */
  batching = true;
  /** Level of detail of batched instances (projected size thresholds in px). */
  lod: LodOptions = { ...DEFAULT_LOD };
  batchLayer = new THREE.Group();
  batches: { items: number[]; mesh: THREE.InstancedMesh; coarse: THREE.InstancedMesh; box: THREE.InstancedMesh; mats: THREE.Matrix4[]; boxMats: THREE.Matrix4[]; centers: THREE.Vector3[]; radius: number }[] = [];
  edgeChunks: { full: THREE.LineSegments; coarse: THREE.LineSegments; maxR: number }[] = [];
  coarseEdgeCache = new WeakMap<BodyMesh, Float32Array>();

  coarseEdges(d: BodyMesh): Float32Array { return vpBatches.coarseEdges(this, d); }
  meshBatchDirty = true;
  edgeBatchDirty = true;
  lodKey = "";
  lodCounts = { full: 0, coarse: 0, box: 0, none: 0 };
  /** Bodies moved individually (dragging) stay out of the batches until the next setBodies. */
  unbatched = new Set<number>();
  /** Component visibility per body (setBodyVisible). */
  bodyOn: boolean[] = [];

  /** Simplified geometry per shared geometry (coarse LOD); the geometry itself when simplifying does not pay. */
  coarseGeoms = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();

  coarseGeom(g: THREE.BufferGeometry): THREE.BufferGeometry { return vpBatches.coarseGeom(this, g); }

  markBatches(edges = true) { return vpBatches.markBatches(this, edges); }

  batchable(i: number): boolean { return vpBatches.batchable(this, i); }

  rebuildBatches() { return vpBatches.rebuildBatches(this); }

  /** Per-instance frustum culling and level of detail of the batches (when the view changed). */
  updateLod() { return vpBatches.updateLod(this); }

  // ------------------------------------------------------- realistic ---
  realistic = false;
  realMetal = true;
  capturing = false;
  sun = new THREE.DirectionalLight(0xffffff, 1.5);
  ground: THREE.Mesh | null = null;

  /** Studio rendering: shadows on a ground plane, stronger reflections, metal / plastic look. */
  setRealistic(on: boolean, metal = this.realMetal) { return vpRenderer.setRealistic(this, on, metal); }

  updateRealism() { return vpRenderer.updateRealism(this); }

  /** PNG of the current view at `scale` × screen resolution (no triad / labels). */
  capture(scale = 2): string { return vpRenderer.capture(this, scale); }

  resultMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });

  /**
   * Analysis result display: per-vertex colours and optionally displaced
   * vertex positions for each body. `null` restores the normal display.
   */
  setResult(per: ({ colors: Float32Array; positions?: Float32Array } | null)[] | null) { return vpBodies.setResult(this, per); }

  preview: THREE.Mesh | null = null;

  /** Show a separate mesh (e.g. an optimised shape) instead of the bodies; null restores. */
  setPreviewMesh(m: { positions: Float32Array; indices: Uint32Array; colors?: Float32Array } | null, color = "#6aa7e8") { return vpBodies.setPreviewMesh(this, m, color); }

  toolpath: THREE.Group | null = null;

  /** Toolpath overlay: cutting (solid) and rapid (dashed) line segments in world mm; null clears. */
  setToolpath(cut: Float32Array | null, rapid?: Float32Array) { return vpBodies.setToolpath(this, cut, rapid); }

  /** Dashed trail lines (exploded views). */
  setTrails(segs: [Vec3, Vec3][]) { return vpBodies.setTrails(this, segs); }

  setThreads(threads: ThreadInfo[]) { return vpBodies.setThreads(this, threads); }

  setBodies(bodies: BodyMesh[], pickBodies?: BodyMesh[], colors?: (string | undefined)[], matrices?: THREE.Matrix4[]) { return vpBodies.setBodies(this, bodies, pickBodies, colors, matrices); }

  /** Zebra stripes on all bodies (on) or the normal materials (off). */
  setZebra(on: boolean) { return vpBodies.setZebra(this, on); }

  setMaterialColor(color: string) { return vpBodies.setMaterialColor(this, color); }

  /** Bodies' visibility (hidden assembly components). */
  setBodyVisible(i: number, on: boolean) { return vpBodies.setBodyVisible(this, i, on); }

  setStyle(s: VisualStyle) { return vpBodies.setStyle(this, s); }

  applyStyle() { return vpBodies.applyStyle(this); }

  /** Single section plane (stage 1 API: back faces shown inside, no caps). */
  setSection(plane: THREE.Plane | null) { return vpSections.setSection(this, plane); }

  /**
   * Section planes (up to three; material kept where all distances are ≥ 0)
   * with optional filled, hatched caps.
   */
  setSections(planes: THREE.Plane[], opts: { caps?: boolean; hatch?: boolean } = {}) { return vpSections.setSections(this, planes, opts); }

  applyClip() { return vpSections.applyClip(this); }

  /** Current section planes (copies), for saved views. */
  sectionPlanes(): THREE.Plane[] { return vpSections.sectionPlanes(this); }

  /** Restores section planes (saved views); keeps the current caps / hatch settings. */
  setSectionPlanes(planes: THREE.Plane[]) { return vpSections.setSectionPlanes(this, planes); }

  /** Section planes from the X / Y / Z section state (on/off, offset, flip, caps, hatch). */
  setSectionState(s: SectionState) { return vpSections.setSectionState(this, s); }

  /** Whether a world point is kept by the section planes. */
  keptBySection(p: THREE.Vector3): boolean { return vpSections.keptBySection(this, p); }

  rebuildCaps() { return vpSections.rebuildCaps(this); }

  // ------------------------------------------------------- transparency ---

  /** X-ray: every body drawn transparent with order-independent blending. */
  setXRay(on: boolean, opacity = this.xrayOpacity) { return vpSections.setXRay(this, on, opacity); }

  /** Per-body opacity (null = opaque again). */
  setBodyOpacity(i: number, opacity: number | null) { return vpSections.setBodyOpacity(this, i, opacity); }

  /** Transparency method in use: weighted blended OIT, sorted fallback, or none. */
  get transparencyMode(): "oit" | "sorted" | "off" {
    return this.transparency.active ? this.transparency.mode : "off";
  }

  applyTransparency() { return vpSections.applyTransparency(this); }

  /** Transparent bodies are drawn by the transparency pass, not by the main render. */
  hideTransparentMeshes() { return vpSections.hideTransparentMeshes(this); }

  renderOIT(): { calls: number; triangles: number } { return vpSections.renderOIT(this); }

  // ----------------------------------------------------- reference data ---

  /** Adds a point cloud (positions in mm, optional rgb 0..1). */
  addPointCloud(id: string, name: string, positions: Float32Array, colors?: Float32Array, pointSize = 2): RefModel { return vpRefs.addPointCloud(this, id, name, positions, colors, pointSize); }

  /** Adds display-only meshes (e.g. an IFC building), one per colour. */
  addRefMeshes(id: string, name: string, parts: { positions: Float32Array; indices: Uint32Array; color: string; opacity?: number }[]): RefModel { return vpRefs.addRefMeshes(this, id, name, parts); }

  removeRefModel(id: string) { return vpRefs.removeRefModel(this, id); }

  setRefModelStyle(id: string, opts: { pointSize?: number; color?: string | null; visible?: boolean }) { return vpRefs.setRefModelStyle(this, id, opts); }

  /** Screen position (CSS pixels, page coordinates) of a world point. */
  worldToScreen(p: Vec3): { x: number; y: number } { return vpCamera.worldToScreen(this, p); }

  modelBounds(): THREE.Box3 { return vpCamera.modelBounds(this); }

  faceGeometry(bi: number, fi: number): THREE.BufferGeometry | null { return vpBodies.faceGeometry(this, bi, fi); }

  edgeGeometry(bi: number, ei: number): THREE.BufferGeometry | null { return vpBodies.edgeGeometry(this, bi, ei); }

  // ------------------------------------------------------------ reference ---

  setRefs(list: { key: string; kind: "plane" | "axis" | "point"; plane?: PlaneDef; dir?: Vec3; origin?: Vec3; label: string; size?: number }[]) { return vpRefs.setRefs(this, list); }

  // -------------------------------------------------------------- picking ---

  ndc(e: { clientX: number; clientY: number }): THREE.Vector2 { return vpPicking.ndc(this, e); }

  ray(e: { clientX: number; clientY: number }): THREE.Ray { return vpPicking.ray(this, e); }

  /** Intersection of the cursor ray with a plane, in world coordinates. */
  rayPlane(e: { clientX: number; clientY: number }, p: PlaneDef): THREE.Vector3 | null { return vpPicking.rayPlane(this, e, p); }

  pick(e: { clientX: number; clientY: number }, kinds = this.pickKinds): Pick | null { return vpPicking.pick(this, e, kinds); }

  /** Picks answered by the GPU ID buffer / ray-BVH fallback. */
  pickStats = { gpu: 0, fallback: 0 };
  /** Use the ID buffer only when the cursor ray crosses at least this many bodies' bounding spheres. */
  gpuPickMinCandidates = 6;

  /** Number of meshes whose bounding sphere the current ray crosses (stops counting at the threshold). */
  rayCandidates(meshes: THREE.Mesh[]): number { return vpPicking.rayCandidates(this, meshes); }

  /**
   * Body and face under the cursor from the GPU ID buffer: null for
   * background, undefined when unavailable (WebGPU, no float buffers).
   */
  gpuPick(e: { clientX: number; clientY: number }): { body: number; face: number; depth: number } | null | undefined { return vpPicking.gpuPick(this, e); }

  /** World point on the model under the cursor (for zoom/orbit pivots). */
  surfacePoint(e: { clientX: number; clientY: number }): THREE.Vector3 | null { return vpPicking.surfacePoint(this, e); }

  /** Triangle BVHs per position / index buffer (built on first pick). */
  bvhs = new WeakMap<ArrayLike<number>, { index: ArrayLike<number>; bvh: TriangleBVH }>();

  /**
   * Ray hits on body meshes (sorted by distance) like Raycaster.intersectObjects,
   * but each mesh is tested through its bounding sphere and a triangle BVH.
   */
  intersectMeshes(meshes: THREE.Mesh[]): THREE.Intersection[] { return vpPicking.intersectMeshes(this, meshes); }

  faceOfTriangle(bi: number, tri: number): number { return vpPicking.faceOfTriangle(this, bi, tri); }

  setHover(p: Pick | null) { return vpPicking.setHover(this, p); }

  setSelection(list: Pick[]) { return vpPicking.setSelection(this, list); }

  /**
   * Persistent coloured face groups (e.g. analysis boundary sets), drawn under
   * the hover/selection highlights so every set stays visible at once.
   */
  setTagged(tags: { picks: Pick[]; color: string; opacity?: number }[]) { return vpPicking.setTagged(this, tags); }

  refreshTags() { return vpPicking.refreshTags(this); }

  refreshHighlights() { return vpPicking.refreshHighlights(this); }

  refreshHighlight(group: THREE.Group, picks: Pick[], color: THREE.Color, isHover: boolean) { return vpPicking.refreshHighlight(this, group, picks, color, isHover); }

  applyBodyMatrix(o: THREE.Object3D, bi: number) { return vpPicking.applyBodyMatrix(this, o, bi); }

  // ----------------------------------------------------------- navigation ---

  onPointerDown(e: PointerEvent) { return vpCamera.onPointerDown(this, e); }

  onPointerMove(e: PointerEvent) { return vpCamera.onPointerMove(this, e); }

  onPointerUp(e: PointerEvent) { return vpCamera.onPointerUp(this, e); }

  onWheel(e: WheelEvent) { return vpCamera.onWheel(this, e); }

  zoomBy(f: number, at?: { clientX: number; clientY: number }) { return vpCamera.zoomBy(this, f, at); }

  pan(dx: number, dy: number) { return vpCamera.pan(this, dx, dy); }

  orbit(dx: number, dy: number, pivot: THREE.Vector3) { return vpCamera.orbit(this, dx, dy, pivot); }

  animateTo(to: ViewState, dur = 380) { return vpCamera.animateTo(this, to, dur); }

  /** Orientation looking from direction `dir` (eye = target + dir). */
  static quatFor(dir: Vec3, upHint?: Vec3): THREE.Quaternion {
    return quatFor(dir, upHint);
  }

  setStandardView(dir: Vec3, animate = true, upHint?: Vec3) { return vpCamera.setStandardView(this, dir, animate, upHint); }

  /** Look straight at a plane (Inventor "Look At"). */
  lookAtPlane(p: PlaneDef, animate = true) { return vpCamera.lookAtPlane(this, p, animate); }

  fitState(quat = this.view.quat): { target: THREE.Vector3; height: number } | null { return vpCamera.fitState(this, quat); }

  fitAll(animate = true) { return vpCamera.fitAll(this, animate); }

  setPerspective(on: boolean) { return vpCamera.setPerspective(this, on); }

  screenshot(): string { return vpRenderer.screenshot(this); }

  /** Project a world point to client pixel coordinates. */
  toScreen(p: THREE.Vector3): { x: number; y: number } { return vpCamera.toScreen(this, p); }
}

