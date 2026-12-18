// Assembly structure difference: components added / removed / moved / changed between two
// versions, matched by component id (then by name).

/** One component of a version: placement and a hash of its part definition. */
export interface StructItem {
  id: string;
  name: string;
  partName: string;
  /** Column-major 4x4 placement. */
  matrix: number[];
  /** Hash of the part document (geometry definition). */
  partHash: string;
}

export type StructStatus = "added" | "removed" | "moved" | "changed" | "moved+changed" | "same";

export interface StructDiffRow {
  status: StructStatus;
  /** Component in A (absent for added). */
  a?: StructItem;
  /** Component in B (absent for removed). */
  b?: StructItem;
  /** Translation distance (mm) and rotation (deg) for moved components. */
  move?: { distance: number; angle: number };
}

/** Short stable hash of a string (FNV-1a, 32 bit, hex). */
export function hashText(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Translation and rotation angle between two rigid placements. */
export function placementDelta(a: number[], b: number[]): { distance: number; angle: number } {
  const distance = Math.hypot(b[12] - a[12], b[13] - a[13], b[14] - a[14]);
  // trace of Ra^T Rb
  let tr = 0;
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) tr += a[c * 4 + r] * b[c * 4 + r];
  const angle = (Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) * 180) / Math.PI;
  return { distance, angle };
}

/** Rows of the structure difference (B order first, then removed components). */
export function structureDiff(a: StructItem[], b: StructItem[], tol = { distance: 1e-4, angle: 1e-3 }): StructDiffRow[] {
  const byId = new Map(a.map((x) => [x.id, x]));
  const byName = new Map<string, StructItem[]>();
  for (const x of a) byName.set(x.name, [...(byName.get(x.name) ?? []), x]);
  const used = new Set<StructItem>();
  const rows: StructDiffRow[] = [];
  for (const y of b) {
    let x = byId.get(y.id);
    if (!x || used.has(x)) x = byName.get(y.name)?.find((c) => !used.has(c));
    if (!x) {
      rows.push({ status: "added", b: y });
      continue;
    }
    used.add(x);
    const move = placementDelta(x.matrix, y.matrix);
    const moved = move.distance > tol.distance || move.angle > tol.angle;
    const changed = x.partHash !== y.partHash;
    rows.push({ status: moved && changed ? "moved+changed" : moved ? "moved" : changed ? "changed" : "same", a: x, b: y, move: moved ? move : undefined });
  }
  for (const x of a) if (!used.has(x)) rows.push({ status: "removed", a: x });
  return rows;
}

/** Counts per status. */
export function structureSummary(rows: StructDiffRow[]): Record<StructStatus, number> {
  const out: Record<StructStatus, number> = { added: 0, removed: 0, moved: 0, changed: 0, "moved+changed": 0, same: 0 };
  for (const r of rows) out[r.status]++;
  return out;
}
