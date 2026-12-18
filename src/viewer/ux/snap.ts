// Measurement snapping (段階 3 閲覧 UX): snap candidates of a body (vertices, edge midpoints,
// circle centres, face centres) and the nearest one to the cursor in screen pixels.
import type { Vec3 } from "../../core/types";

export type SnapKind = "vertex" | "midpoint" | "center" | "face";

export interface SnapCandidate {
  kind: SnapKind;
  p: Vec3;
}

export interface SnapEdge {
  a: Vec3;
  b: Vec3;
  mid: Vec3;
  type: string;
  axis?: { origin: Vec3; radius: number };
}

/** Labels shown next to the snap marker. */
export const SNAP_LABELS: Record<SnapKind, string> = { vertex: "頂点", midpoint: "中点", center: "円の中心", face: "面の中心" };

/** Priority when two candidates are equally close (vertices win over midpoints …). */
const RANK: Record<SnapKind, number> = { vertex: 0, center: 1, midpoint: 2, face: 3 };

const key = (p: Vec3) => p.map((x) => Math.round(x * 1e4)).join(",");

/** Snap candidates of one body's edges (and optionally face centres), without duplicates. */
export function snapCandidates(edges: readonly SnapEdge[], faceCenters: readonly Vec3[] = []): SnapCandidate[] {
  const out: SnapCandidate[] = [];
  const seen = new Set<string>();
  const add = (kind: SnapKind, p: Vec3) => {
    const k = kind + key(p);
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ kind, p });
  };
  for (const e of edges) {
    const closed = Math.hypot(e.a[0] - e.b[0], e.a[1] - e.b[1], e.a[2] - e.b[2]) < 1e-9;
    if (e.type === "CIRCLE" && e.axis) add("center", e.axis.origin);
    add("vertex", e.a);
    if (!closed) add("vertex", e.b);
    if (!closed) add("midpoint", e.mid);
  }
  for (const c of faceCenters) add("face", c);
  return out;
}

/**
 * The candidate nearest to the cursor within `radiusPx` (screen pixels), given a projection
 * of world points to screen pixels. Ties within 2 px prefer vertices, then centres, midpoints.
 */
export function nearestSnap(
  cands: readonly SnapCandidate[],
  cursor: { x: number; y: number },
  project: (p: Vec3) => { x: number; y: number } | null,
  radiusPx = 14,
): (SnapCandidate & { distPx: number }) | null {
  let best: (SnapCandidate & { distPx: number }) | null = null;
  for (const c of cands) {
    const s = project(c.p);
    if (!s) continue;
    const d = Math.hypot(s.x - cursor.x, s.y - cursor.y);
    if (d > radiusPx) continue;
    if (!best || d < best.distPx - 2 || (Math.abs(d - best.distPx) <= 2 && RANK[c.kind] < RANK[best.kind])) best = { ...c, distPx: d };
  }
  return best;
}
