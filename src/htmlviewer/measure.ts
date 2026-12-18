// HTML viewer: point-to-point measurement on the display mesh with snapping to mesh vertices
// (triangle corners, edge polyline points) and to the model edges. Only created when the
// export allowed measurement.
import { BufferGeometry, Float32BufferAttribute, LineBasicMaterial, LineSegments, Points, PointsMaterial, Vector3 } from "three";
import type { HvScene } from "./scene";

export type SnapKind = "vertex" | "edge" | "face";
export interface Snap {
  p: Vector3;
  kind: SnapKind;
}
export interface Measurement {
  a: Vector3;
  b: Vector3;
  dist: number;
}

const VERTEX_PX = 10;
const EDGE_PX = 7;

/** Closest point on segment ab to p. */
function closestOnSeg(p: Vector3, a: Vector3, b: Vector3): Vector3 {
  const ab = b.clone().sub(a);
  const l2 = ab.lengthSq();
  const t = l2 > 0 ? Math.max(0, Math.min(1, p.clone().sub(a).dot(ab) / l2)) : 0;
  return a.clone().addScaledVector(ab, t);
}

export class MeasureTool {
  active = false;
  first: Snap | null = null;
  readonly results: Measurement[] = [];
  private marker: Points;
  private lines: LineSegments;
  onChange: (() => void) | null = null;

  constructor(private s: HvScene) {
    this.marker = new Points(new BufferGeometry(), new PointsMaterial({ color: 0xe8710a, size: 9, sizeAttenuation: false, depthTest: false }));
    this.marker.renderOrder = 30;
    this.lines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xe8710a, depthTest: false }));
    this.lines.renderOrder = 30;
    s.scene.add(this.marker, this.lines);
  }

  /** Snapped point under the cursor: vertex > edge > face. */
  snap(x: number, y: number): Snap | null {
    const hit = this.s.pick(x, y);
    if (!hit) return null;
    const ps = this.s.pixelSize;
    const obj = this.s.objs[hit.body];
    // edge polyline points and segments of the hit body near the hit point
    const pos = obj.edges.geometry.getAttribute("position");
    const m = obj.edges.matrixWorld;
    let vtx: Vector3 | null = null, vd = VERTEX_PX * ps;
    let edg: Vector3 | null = null, ed = EDGE_PX * ps;
    const a = new Vector3(), b = new Vector3();
    for (let i = 0; i + 1 < pos.count; i += 2) {
      a.fromBufferAttribute(pos, i).applyMatrix4(m);
      b.fromBufferAttribute(pos, i + 1).applyMatrix4(m);
      for (const v of [a, b]) {
        const d = v.distanceTo(hit.point);
        if (d < vd) (vd = d), (vtx = v.clone());
      }
      const c = closestOnSeg(hit.point, a, b);
      const d = c.distanceTo(hit.point);
      if (d < ed) (ed = d), (edg = c);
    }
    if (vtx) return { p: vtx, kind: "vertex" };
    if (edg) return { p: edg, kind: "edge" };
    for (const v of hit.tri) if (v.distanceTo(hit.point) < VERTEX_PX * ps) return { p: v.clone(), kind: "vertex" };
    return { p: hit.point, kind: "face" };
  }

  hover(x: number, y: number): Snap | null {
    const sn = this.active ? this.snap(x, y) : null;
    this.draw(sn);
    return sn;
  }

  /** Click: first point, then the second (adds a measurement). */
  click(x: number, y: number): Measurement | null {
    const sn = this.snap(x, y);
    if (!sn) return null;
    if (!this.first) {
      this.first = sn;
      this.draw(null);
      return null;
    }
    const r = { a: this.first.p, b: sn.p, dist: this.first.p.distanceTo(sn.p) };
    this.results.push(r);
    this.first = null;
    this.draw(null);
    this.onChange?.();
    return r;
  }

  clear() {
    this.results.length = 0;
    this.first = null;
    this.draw(null);
    this.onChange?.();
  }

  private draw(cur: Snap | null) {
    const pts: number[] = [];
    if (this.first) pts.push(...this.first.p.toArray());
    if (cur) pts.push(...cur.p.toArray());
    const segs: number[] = [];
    for (const r of this.results) {
      segs.push(...r.a.toArray(), ...r.b.toArray());
      pts.push(...r.a.toArray(), ...r.b.toArray());
    }
    if (this.first && cur) segs.push(...this.first.p.toArray(), ...cur.p.toArray());
    this.marker.geometry.setAttribute("position", new Float32BufferAttribute(pts, 3));
    this.lines.geometry.setAttribute("position", new Float32BufferAttribute(segs, 3));
    this.marker.geometry.computeBoundingSphere();
    this.lines.geometry.computeBoundingSphere();
    this.s.invalidate();
  }
}

export function measureText(r: Measurement): string {
  const d = r.b.clone().sub(r.a);
  return `${r.dist.toFixed(2)} mm (ΔX ${d.x.toFixed(2)} ΔY ${d.y.toFixed(2)} ΔZ ${d.z.toFixed(2)})`;
}
