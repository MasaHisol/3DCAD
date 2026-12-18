// 3D display of a comparison: B (unchanged grey or deviation colours), a ghost of A, and the
// added (green) / removed (red) material. The model is hidden while the comparison is shown.
import * as THREE from "three";
import type { Viewport } from "../viewer/viewport";
import type { CompareResult } from "./compute";
import { heatColors } from "./deviation";
import type { TriMesh } from "./mesh";

export type CompareMode = "diff" | "heatmap";

export interface HeatSettings {
  /** Colour range ±range (mm); 0 = automatic (largest deviation). */
  range: number;
  /** Tolerance band ±tol (mm) shown grey. */
  tol: number;
}

const geom = (m: TriMesh) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
  g.setIndex(new THREE.BufferAttribute(m.indices, 1));
  g.computeVertexNormals();
  return g;
};

export class CompareView {
  readonly group = new THREE.Group();
  private itemsB: THREE.Mesh[] = [];
  private itemsA: THREE.Mesh[] = [];
  private added: THREE.Mesh;
  private removed: THREE.Mesh;
  private matB = new THREE.MeshStandardMaterial({ color: 0xb8bec6, roughness: 0.55, metalness: 0.05, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  private matHeat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0 });
  private matGhost = new THREE.MeshBasicMaterial({ color: 0x5577aa, transparent: true, opacity: 0.12, depthWrite: false });
  private matHi = new THREE.MeshStandardMaterial({ color: 0xffb020, emissive: 0x553300, roughness: 0.5 });
  mode: CompareMode = "diff";
  showGhost = true;
  showUnchanged = true;
  heat: HeatSettings = { range: 0, tol: 0.01 };
  private highlighted: { side: "A" | "B"; index: number } | null = null;
  private prevVisible = true;

  constructor(
    private vp: Viewport,
    readonly result: CompareResult,
  ) {
    this.group.name = "compare";
    const r = result;
    this.itemsB = r.meshB.map((m) => new THREE.Mesh(geom(m), this.matB));
    this.itemsA = r.meshA.map((m) => {
      const mesh = new THREE.Mesh(geom(m), this.matGhost);
      mesh.renderOrder = 5;
      return mesh;
    });
    this.added = new THREE.Mesh(geom(r.diff.added), new THREE.MeshStandardMaterial({ color: 0x2fbf4a, emissive: 0x0b3d14, roughness: 0.5 }));
    this.removed = new THREE.Mesh(geom(r.diff.removed), new THREE.MeshBasicMaterial({ color: 0xe0362c, transparent: true, opacity: 0.55, depthWrite: false }));
    this.removed.renderOrder = 6;
    this.group.add(...this.itemsB, this.added, this.removed, ...this.itemsA);
    this.prevVisible = vp.clipGroup.visible;
    vp.clipGroup.visible = false;
    vp.scene.add(this.group);
    this.apply();
  }

  /** Effective heat range. */
  get range() {
    return this.heat.range > 0 ? this.heat.range : this.result.dev.maxAbs || 1;
  }

  apply() {
    const heat = this.mode === "heatmap";
    if (heat) {
      const cols = heatColors(this.result.dev.values, this.range, this.heat.tol);
      let off = 0;
      for (const m of this.itemsB) {
        const n = m.geometry.getAttribute("position").count;
        m.geometry.setAttribute("color", new THREE.BufferAttribute(cols.slice(off * 3, (off + n) * 3), 3));
        off += n;
      }
    }
    this.itemsB.forEach((m, i) => {
      m.material = this.highlighted?.side === "B" && this.highlighted.index === i ? this.matHi : heat ? this.matHeat : this.matB;
      m.visible = heat || this.showUnchanged || m.material === this.matHi;
    });
    this.itemsA.forEach((m, i) => {
      const hi = this.highlighted?.side === "A" && this.highlighted.index === i;
      m.material = hi ? this.matHi : this.matGhost;
      m.visible = this.showGhost || hi;
    });
    this.added.visible = this.removed.visible = !heat;
    this.vp.invalidate();
  }

  highlight(side: "A" | "B" | null, index = -1) {
    this.highlighted = side ? { side, index } : null;
    this.apply();
  }

  /** Bounds of a highlighted component (to frame it). */
  itemBox(side: "A" | "B", index: number): THREE.Box3 | null {
    const m = (side === "A" ? this.itemsA : this.itemsB)[index];
    if (!m) return null;
    m.geometry.computeBoundingBox();
    return m.geometry.boundingBox;
  }

  /** Deviation at a picked point of B (interpolated), or null when B is not hit. */
  probe(ndc: { x: number; y: number }): { point: THREE.Vector3; value: number } | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), this.vp.camera as THREE.PerspectiveCamera);
    const hits = ray.intersectObjects(this.itemsB.filter((m) => m.visible), false);
    const h = hits[0];
    if (!h?.face) return null;
    const mi = this.itemsB.indexOf(h.object as THREE.Mesh);
    let off = 0;
    for (let i = 0; i < mi; i++) off += this.itemsB[i].geometry.getAttribute("position").count;
    const v = this.result.dev.values;
    const bc = new THREE.Vector3();
    const pos = (h.object as THREE.Mesh).geometry.getAttribute("position");
    const P = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
    THREE.Triangle.getBarycoord(h.point, P(h.face.a), P(h.face.b), P(h.face.c), bc);
    const value = bc.x * v[off + h.face.a] + bc.y * v[off + h.face.b] + bc.z * v[off + h.face.c];
    return { point: h.point, value };
  }

  dispose() {
    this.vp.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    for (const m of [this.matB, this.matHeat, this.matGhost, this.matHi, this.added.material, this.removed.material] as THREE.Material[]) m.dispose();
    this.vp.clipGroup.visible = this.prevVisible;
    this.vp.invalidate();
  }
}
