// 2D -> 3D link preview (stage 4): a small floating 3D view of the model with
// the entities behind the selected drawing items highlighted. It follows the
// drawing selection while open ("3D で表示").

import * as THREE from "three";
import type { BodyMesh } from "../../kernel/protocol";
import { h } from "../../ui/dom";
import { panel, type PanelHandle } from "../../ui/kit";
import type { LinkTargets } from "./targets";

const HI = 0xf97316;

export class LinkPreview {
  private handle: PanelHandle | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
  private root = new THREE.Group();
  private info!: HTMLElement;
  private bodies: BodyMesh[] = [];
  private orbit = { yaw: 0, pitch: 0 };
  private base: { dir: THREE.Vector3; up: THREE.Vector3 } = { dir: new THREE.Vector3(1, -1, 1).normalize(), up: new THREE.Vector3(0, 0, 1) };
  private center = new THREE.Vector3();
  private radius = 1;
  /** Last shown targets (e2e / tests read it). */
  last: LinkTargets | null = null;

  constructor(private host: HTMLElement) {
    this.scene.add(this.root);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const dl = new THREE.DirectionalLight(0xffffff, 0.9);
    dl.position.set(1, 2, 3);
    this.camera.add(dl);
    this.scene.add(this.camera);
  }

  get open() {
    return !!this.handle;
  }

  close() {
    this.handle?.close();
  }

  private mount() {
    const canvas = h("canvas", { class: "dw-link-canvas", width: "360", height: "280", style: "width:360px;height:280px;display:block;cursor:grab;border-radius:4px" }) as HTMLCanvasElement;
    this.info = h("div", { class: "dw-link-info", style: "font-size:12px;margin-top:6px;color:var(--text-2, #666)" });
    const body = h("div", { class: "dw-link-body", style: "padding:8px" }, canvas, this.info);
    this.handle = panel({
      id: "dw-link-preview",
      title: "3D で表示",
      icon: "part",
      body,
      host: this.host,
      width: 380,
      onClose: () => {
        this.renderer?.dispose();
        this.renderer = null;
        this.handle = null;
      },
    });
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.renderer.setSize(360, 280, false);
      this.renderer.setClearColor(0xf3f5f8, 1);
    } catch {
      this.info.textContent = "3D 表示を初期化できませんでした (WebGL)";
    }
    // drag to orbit around the model
    canvas.addEventListener("pointerdown", (e) => {
      let x = e.clientX, y = e.clientY;
      canvas.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        this.orbit.yaw -= (ev.clientX - x) * 0.01;
        this.orbit.pitch = Math.max(-1.5, Math.min(1.5, this.orbit.pitch + (ev.clientY - y) * 0.01));
        x = ev.clientX;
        y = ev.clientY;
        this.draw();
      };
      const up = () => {
        canvas.removeEventListener("pointermove", move);
        canvas.removeEventListener("pointerup", up);
      };
      canvas.addEventListener("pointermove", move);
      canvas.addEventListener("pointerup", up);
    });
  }

  /** Show the model with the targets highlighted (opens the panel if needed). */
  show(bodies: BodyMesh[], t: LinkTargets) {
    if (!this.handle) this.mount();
    this.last = t;
    const edgeSet = new Set(t.edges.map((e) => `${e.body}:${e.index}`));
    const faceSet = new Set(t.faces.map((f) => `${f.body}:${f.index}`));
    this.handle!.el.dataset.edges = [...edgeSet].join(",");
    this.handle!.el.dataset.faces = [...faceSet].join(",");
    this.build(bodies, edgeSet, faceSet);
    if (t.frame) {
      const d = new THREE.Vector3(...t.frame.dir).normalize();
      const x = new THREE.Vector3(...t.frame.xAxis).normalize();
      // a little off-axis so faces seen edge-on in the drawing stay visible
      const up = new THREE.Vector3().crossVectors(d, x).normalize();
      this.base = { dir: d.clone().add(x.clone().multiplyScalar(0.35)).add(up.clone().multiplyScalar(0.35)).normalize(), up };
      this.orbit = { yaw: 0, pitch: 0 };
    }
    const n = t.edges.length;
    this.info.textContent = n
      ? `${t.label}: エッジ ${n} 本・面 ${t.faces.length} 枚を強調表示${t.unresolved ? ` (${t.unresolved} 個の参照は 3D に対応付けできません)` : ""}`
      : t.label === "選択なし"
        ? "図面で寸法またはビューを選択してください"
        : `${t.label}: モデル全体 (${t.unresolved ? "対応する 3D 要素が見つかりません" : "ビューの向き"})`;
    this.draw();
  }

  private build(bodies: BodyMesh[], edges: Set<string>, faces: Set<string>) {
    for (const c of [...this.root.children]) {
      this.root.remove(c);
      c.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose?.();
      });
    }
    this.bodies = bodies;
    const box = new THREE.Box3();
    bodies.forEach((b, bi) => {
      box.expandByPoint(new THREE.Vector3(...b.bbox[0]));
      box.expandByPoint(new THREE.Vector3(...b.bbox[1]));
      const pos = new THREE.BufferAttribute(b.positions, 3), nrm = new THREE.BufferAttribute(b.normals, 3);
      const plain: number[] = [], hi: number[] = [];
      for (let f = 0; f < b.faces.length; f++) {
        const s = b.faceRanges[2 * f], n = b.faceRanges[2 * f + 1];
        const into = faces.has(`${bi}:${f}`) ? hi : plain;
        for (let k = s; k < s + n; k++) into.push(b.indices[k]);
      }
      for (const [idx, color] of [[plain, 0xb8c2cf], [hi, HI]] as const) {
        if (!idx.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", pos);
        g.setAttribute("normal", nrm);
        g.setIndex(idx);
        const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide }));
        this.root.add(m);
      }
      const plainE: number[] = [], hiE: number[] = [];
      for (let e = 0; e < b.edges.length; e++) {
        const s = b.edgeRanges[2 * e], n = b.edgeRanges[2 * e + 1];
        const into = edges.has(`${bi}:${e}`) ? hiE : plainE;
        for (let k = s; k < s + n - 1; k++) for (const q of [k, k + 1]) into.push(b.edgePositions[3 * q], b.edgePositions[3 * q + 1], b.edgePositions[3 * q + 2]);
      }
      for (const [arr, color] of [[plainE, 0x334155], [hiE, 0xd9480f]] as const) {
        if (!arr.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3));
        const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, depthTest: color === 0x334155 }));
        if (color !== 0x334155) l.renderOrder = 2;
        this.root.add(l);
      }
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, -1, -1), new THREE.Vector3(1, 1, 1));
    box.getCenter(this.center);
    this.radius = Math.max(1e-3, box.getSize(new THREE.Vector3()).length() / 2);
  }

  private draw() {
    if (!this.renderer) return;
    const { dir, up } = this.base;
    const d = dir.clone().applyAxisAngle(up, this.orbit.yaw);
    const right = new THREE.Vector3().crossVectors(up, d).normalize();
    d.applyAxisAngle(right, this.orbit.pitch);
    const r = this.radius * 0.85, aspect = 360 / 280;
    Object.assign(this.camera, { left: -r * aspect, right: r * aspect, top: r, bottom: -r });
    this.camera.position.copy(this.center).add(d.multiplyScalar(this.radius * 4));
    this.camera.up.copy(up);
    this.camera.lookAt(this.center);
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }

  /** Bodies currently shown (for refreshes after a model change). */
  get shown() {
    return this.bodies;
  }
}
