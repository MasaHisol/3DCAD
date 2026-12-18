// HTML viewer: three.js scene of the exported display meshes with the app's camera model
// (target + orientation + view height, orthographic), orbit / pan / zoom, fit and standard
// views, per-item visibility / transparency / colour, one section plane and picking.
import { Box3, BufferAttribute, BufferGeometry, DirectionalLight, Float32BufferAttribute, HemisphereLight, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, OrthographicCamera, Plane, Quaternion, Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer } from "three";
import type { BodyMesh } from "../kernel/protocol";
import type { Vec3 } from "../core/types";
import type { HvCamera, HvDoc } from "./payload";

export interface BodyObj {
  mesh: Mesh;
  edges: LineSegments;
  item: string;
  mat: MeshStandardMaterial;
  base: string;
}

export interface Hit {
  body: number;
  point: Vector3;
  /** World positions of the hit triangle's corners. */
  tri: Vector3[];
}

export interface ViewSt {
  target: Vector3;
  quat: Quaternion;
  height: number;
}

const STD: Record<string, [Vec3, Vec3]> = {
  front: [[0, 0, 1], [0, 1, 0]],
  back: [[0, 0, -1], [0, 1, 0]],
  top: [[0, 1, 0], [0, 0, -1]],
  bottom: [[0, -1, 0], [0, 0, 1]],
  right: [[1, 0, 0], [0, 1, 0]],
  left: [[-1, 0, 0], [0, 1, 0]],
  iso: [[1, 1, 1], [0, 1, 0]],
};

export function quatFor(dir: Vec3, up: Vec3): Quaternion {
  const z = new Vector3(...dir).normalize();
  const x = new Vector3(...up).cross(z).normalize();
  const y = z.clone().cross(x);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
}

export class HvScene {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  view: ViewSt = { target: new Vector3(), quat: new Quaternion(), height: 100 };
  readonly objs: BodyObj[] = [];
  hidden = new Set<string>();
  transparent = new Set<string>();
  colors: Record<string, string> = {};
  selected = new Set<string>();
  section: Plane | null = null;
  readonly box = new Box3();
  readonly listeners = new Set<() => void>();
  onClick: ((e: PointerEvent) => void) | null = null;
  onContext: ((e: MouseEvent) => void) | null = null;
  onHover: ((e: PointerEvent) => void) | null = null;
  private dirty = true;
  private anim: { from: ViewSt; to: ViewSt; t0: number } | null = null;
  private drag: { mode: "orbit" | "pan"; x: number; y: number; sx: number; sy: number; moved: boolean } | null = null;
  private suppressMenu = false;
  private w = 1;
  private h = 1;
  private readonly edgeMat = new LineBasicMaterial({ color: 0x1f2933, transparent: true, opacity: 0.55 });

  constructor(readonly el: HTMLElement, doc: HvDoc, meshes: BodyMesh[]) {
    this.renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0xeef1f5);
    this.renderer.localClippingEnabled = true;
    el.appendChild(this.renderer.domElement);
    this.scene.add(new HemisphereLight(0xf4f7ff, 0x5c6470, 0.9));
    const key = new DirectionalLight(0xffffff, 1.9);
    key.position.set(-0.6, 0.9, 1);
    const fill = new DirectionalLight(0xdfe8ff, 0.5);
    fill.position.set(1, -0.2, 0.6);
    this.camera.add(key, key.target, fill, fill.target);
    this.scene.add(this.camera);
    const geoms = meshes.map((m) => this.geometry(m));
    const itemOf = new Map<number, string>();
    for (const it of doc.items) for (const b of it.bodies) itemOf.set(b, it.id);
    doc.bodies.forEach((b, i) => {
      const g = geoms[b.mesh];
      if (!g) return;
      const mat = new MeshStandardMaterial({ color: b.color, metalness: 0.1, roughness: 0.55, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      const mesh = new Mesh(g.tri, mat);
      const edges = new LineSegments(g.edge, this.edgeMat);
      mesh.userData.body = i;
      for (const o of [mesh, edges]) {
        if (b.matrix) {
          o.matrixAutoUpdate = false;
          o.matrix.fromArray(b.matrix);
        }
        o.updateMatrixWorld(true);
        this.scene.add(o);
      }
      this.box.expandByObject(mesh);
      this.objs.push({ mesh, edges, item: itemOf.get(i) ?? `b${i}`, mat, base: b.color });
    });
    this.setCamera(doc.home);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    this.bindInput();
    const loop = () => {
      requestAnimationFrame(loop);
      this.tick();
    };
    requestAnimationFrame(loop);
  }

  private geometry(m: BodyMesh) {
    const tri = new BufferGeometry();
    tri.setAttribute("position", new BufferAttribute(m.positions, 3));
    tri.setAttribute("normal", new BufferAttribute(m.normals, 3));
    tri.setIndex(new BufferAttribute(m.indices, 1));
    tri.computeBoundingSphere();
    const segs: number[] = [];
    const P = m.edgePositions;
    for (let ei = 0; ei + 1 < m.edgeRanges.length; ei += 2) {
      const s = m.edgeRanges[ei], n = m.edgeRanges[ei + 1];
      for (let k = 0; k + 1 < n; k++) {
        const a = (s + k) * 3, b = (s + k + 1) * 3;
        segs.push(P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2]);
      }
    }
    const edge = new BufferGeometry();
    edge.setAttribute("position", new Float32BufferAttribute(segs, 3));
    return { tri, edge };
  }

  invalidate() {
    this.dirty = true;
  }

  get aspect() {
    return this.w / this.h;
  }

  /** World size of one CSS pixel. */
  get pixelSize() {
    return this.view.height / this.h;
  }

  private resize() {
    this.w = Math.max(1, this.el.clientWidth);
    this.h = Math.max(1, this.el.clientHeight);
    this.renderer.setSize(this.w, this.h);
    this.updateCamera();
  }

  updateCamera() {
    const v = this.view;
    const dir = new Vector3(0, 0, 1).applyQuaternion(v.quat);
    const o = this.camera;
    o.left = (-v.height * this.aspect) / 2;
    o.right = (v.height * this.aspect) / 2;
    o.top = v.height / 2;
    o.bottom = -v.height / 2;
    const far = Math.max(5000, v.height * 50, this.box.isEmpty() ? 0 : this.box.getBoundingSphere(new Sphere()).radius * 4);
    o.near = -far;
    o.far = far;
    o.position.copy(v.target).addScaledVector(dir, far * 0.25);
    o.up.set(0, 1, 0).applyQuaternion(v.quat);
    o.lookAt(v.target);
    o.updateProjectionMatrix();
    o.updateMatrixWorld();
    this.invalidate();
  }

  setCamera(c: HvCamera, animate = false) {
    const to = { target: new Vector3(...c.target), quat: new Quaternion(...c.quat).normalize(), height: c.height };
    if (animate) this.anim = { from: { target: this.view.target.clone(), quat: this.view.quat.clone(), height: this.view.height }, to, t0: performance.now() };
    else {
      this.anim = null;
      this.view = to;
      this.updateCamera();
    }
  }

  cameraState(): HvCamera {
    const v = this.view;
    return { target: v.target.toArray() as Vec3, quat: v.quat.toArray() as [number, number, number, number], height: v.height };
  }

  stdView(name: string) {
    const [d, u] = STD[name] ?? STD.iso;
    const q = quatFor(d, u);
    this.fit(undefined, true, q);
  }

  /** Fit the visible items (or the given ones) into the view. */
  fit(items?: Set<string>, animate = true, quat = this.view.quat) {
    const box = new Box3();
    for (const o of this.objs) if (o.mesh.visible && (!items || items.has(o.item))) box.expandByObject(o.mesh);
    if (box.isEmpty()) return;
    const s = box.getBoundingSphere(new Sphere());
    const height = (s.radius * 2.3) / Math.min(1, this.aspect);
    this.setCamera({ target: s.center.toArray() as Vec3, quat: quat.toArray() as [number, number, number, number], height }, animate);
  }

  private tick() {
    if (this.anim) {
      const t = Math.min(1, (performance.now() - this.anim.t0) / 300);
      const k = t * t * (3 - 2 * t);
      const { from, to } = this.anim;
      this.view = { target: from.target.clone().lerp(to.target, k), quat: from.quat.clone().slerp(to.quat, k), height: from.height + (to.height - from.height) * k };
      if (t >= 1) this.anim = null;
      this.updateCamera();
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
    for (const f of this.listeners) f();
  }

  /** Re-applies visibility / transparency / colour / selection / section to the materials. */
  applyState() {
    const planes = this.section ? [this.section] : [];
    for (const o of this.objs) {
      const vis = !this.hidden.has(o.item);
      o.mesh.visible = o.edges.visible = vis;
      const tr = this.transparent.has(o.item);
      o.mat.color.set(this.colors[o.item] ?? o.base);
      o.mat.transparent = tr;
      o.mat.opacity = tr ? 0.25 : 1;
      o.mat.depthWrite = !tr;
      o.mat.emissive.set(this.selected.has(o.item) ? 0x1f6feb : 0x000000);
      o.mat.emissiveIntensity = 0.35;
      o.mat.clippingPlanes = planes;
      o.mat.side = planes.length ? 2 : 0; // DoubleSide shows the inside of cut bodies
      o.mat.needsUpdate = true;
      o.edges.renderOrder = tr ? 1 : 0;
    }
    this.edgeMat.clippingPlanes = planes;
    this.edgeMat.needsUpdate = true;
    this.invalidate();
  }

  // ------------------------------------------------------------ picking ---

  ndc(x: number, y: number): Vector2 {
    const r = this.el.getBoundingClientRect();
    return new Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  }

  pick(x: number, y: number): Hit | null {
    const rc = new Raycaster();
    rc.setFromCamera(this.ndc(x, y), this.camera);
    const meshes = this.objs.filter((o) => o.mesh.visible).map((o) => o.mesh);
    for (const h of rc.intersectObjects(meshes, false)) {
      if (this.section && this.section.distanceToPoint(h.point) < 0) continue;
      const m = h.object as Mesh;
      const pos = m.geometry.getAttribute("position");
      const f = h.face!;
      const tri = [f.a, f.b, f.c].map((i) => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
      return { body: m.userData.body as number, point: h.point.clone(), tri };
    }
    return null;
  }

  /** Viewport pixel position of a world point. */
  project(p: Vector3 | Vec3): { x: number; y: number } {
    const v = (Array.isArray(p) ? new Vector3(...p) : p.clone()).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.w, y: ((1 - v.y) / 2) * this.h };
  }

  size() {
    return { w: this.w, h: this.h };
  }

  // ------------------------------------------------------------ input ---

  private bindInput() {
    const c = this.renderer.domElement;
    c.style.touchAction = "none";
    c.addEventListener("pointerdown", (e) => {
      const mode = e.button === 0 && !e.shiftKey ? "orbit" : "pan";
      this.drag = { mode, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener("pointermove", (e) => {
      const d = this.drag;
      if (!d) return void this.onHover?.(e);
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 3) d.moved = true;
      if (!d.moved) return;
      d.x = e.clientX;
      d.y = e.clientY;
      this.anim = null;
      if (d.mode === "orbit") this.orbit(dx, dy);
      else this.pan(dx, dy);
    });
    c.addEventListener("pointerup", (e) => {
      const d = this.drag;
      this.drag = null;
      if (!d) return;
      if (d.moved && e.button === 2) this.suppressMenu = true;
      if (!d.moved && e.button === 0) this.onClick?.(e);
    });
    c.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (this.suppressMenu) return void (this.suppressMenu = false);
      this.onContext?.(e);
    });
    c.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.zoomAt(e.clientX, e.clientY, Math.exp(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) * 0.0015));
      },
      { passive: false },
    );
    c.addEventListener("dblclick", () => this.fit());
  }

  private orbit(dx: number, dy: number) {
    const v = this.view;
    const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -dx * 0.008);
    const right = new Vector3(1, 0, 0).applyQuaternion(v.quat);
    const pitch = new Quaternion().setFromAxisAngle(right, -dy * 0.008);
    v.quat = yaw.multiply(pitch).multiply(v.quat).normalize();
    this.updateCamera();
  }

  private pan(dx: number, dy: number) {
    const v = this.view, ps = this.pixelSize;
    const right = new Vector3(1, 0, 0).applyQuaternion(v.quat), up = new Vector3(0, 1, 0).applyQuaternion(v.quat);
    v.target.addScaledVector(right, -dx * ps).addScaledVector(up, dy * ps);
    this.updateCamera();
  }

  zoomAt(x: number, y: number, k: number) {
    const v = this.view;
    const n = this.ndc(x, y);
    const right = new Vector3(1, 0, 0).applyQuaternion(v.quat), up = new Vector3(0, 1, 0).applyQuaternion(v.quat);
    const before = v.target.clone().addScaledVector(right, (n.x * v.height * this.aspect) / 2).addScaledVector(up, (n.y * v.height) / 2);
    v.height = Math.min(1e6, Math.max(1e-3, v.height * k));
    const after = v.target.clone().addScaledVector(right, (n.x * v.height * this.aspect) / 2).addScaledVector(up, (n.y * v.height) / 2);
    v.target.add(before.sub(after));
    this.anim = null;
    this.updateCamera();
  }
}
