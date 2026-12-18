// The comparison itself: world meshes of both versions (optionally best-fit aligned), added /
// removed material (Manifold booleans), the deviation map of B against A and the structure diff.
import { booleanDiff, type BooleanDiff } from "./manifold";
import { deviation, type DeviationResult } from "./deviation";
import { icpAlign, type Mat4 } from "./icp";
import { bounds, concat, placedMesh, subdivide, transformPositions, type TriMesh } from "./mesh";
import type { CompareModel } from "./sources";
import { structureDiff, type StructDiffRow } from "./structure";

export interface CompareResult {
  a: CompareModel;
  b: CompareModel;
  /** World meshes per component (index-aligned with a.items / b.items). */
  meshA: TriMesh[];
  meshB: TriMesh[];
  diff: BooleanDiff;
  /** Deviation of every vertex of meshB (concatenated in item order). */
  dev: DeviationResult;
  /** Structure difference (when both versions are assemblies). */
  structure: StructDiffRow[] | null;
  /** Best-fit transform applied to B (null: shared coordinates). */
  align: { matrix: Mat4; rms: number } | null;
  timeMs: number;
}

export async function compareModels(a: CompareModel, b: CompareModel, opts: { bestFit?: boolean } = {}): Promise<CompareResult> {
  const t0 = performance.now();
  const meshA = a.items.map((it) => placedMesh(it.bodies));
  let meshB = b.items.map((it) => placedMesh(it.bodies));
  const allA = concat(meshA);
  let align: CompareResult["align"] = null;
  if (opts.bestFit && allA.indices.length) {
    align = icpAlign(allA, concat(meshB));
    const m = align.matrix;
    meshB = meshB.map((x) => ({ positions: transformPositions(x.positions, m), indices: x.indices }));
  }
  // sample the inside of large faces too (deviation colours are per vertex)
  const [lo, hi] = bounds(concat(meshB).positions);
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
  meshB = meshB.map((x) => subdivide(x, diag / 60, 400000 / Math.max(1, meshB.length)));
  const allB = concat(meshB);
  // each body is its own solid for the booleans (bodies of a part / components may overlap)
  const bodiesA = a.items.flatMap((it) => it.bodies.map((bd) => placedMesh([bd])));
  const bodiesB = b.items.flatMap((it) => it.bodies.map((bd) => placedMesh([bd])));
  const m = align?.matrix;
  const diff = await booleanDiff(bodiesA, m ? bodiesB.map((x) => ({ positions: transformPositions(x.positions, m), indices: x.indices })) : bodiesB);
  const dev = deviation(allA, allB);
  const structure = a.structure && b.structure ? structureDiff(a.structure, b.structure) : null;
  return { a, b, meshA, meshB, diff, dev, structure, align, timeMs: performance.now() - t0 };
}

/** Numbers of a result (tests, e2e and the panel). */
export function summary(r: CompareResult) {
  return {
    a: r.a.label,
    b: r.b.label,
    addedVolume: r.diff.addedVolume,
    removedVolume: r.diff.removedVolume,
    volumeA: r.diff.volumeA,
    volumeB: r.diff.volumeB,
    skipped: r.diff.skipped.length,
    devMin: r.dev.min,
    devMax: r.dev.max,
    devMaxAbs: r.dev.maxAbs,
    devRms: r.dev.rms,
    structure: r.structure?.map((x) => ({ status: x.status, name: (x.b ?? x.a)!.name })) ?? null,
    aligned: !!r.align,
  };
}
