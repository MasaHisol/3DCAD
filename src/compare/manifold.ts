// Manifold (Apache-2.0, https://github.com/elalish/manifold): fast and robust mesh booleans.
// The WASM module is bundled (offline) and loaded on first use. Shared by the 3D comparison and,
// later, mesh editing / 3D printing / interference volumes.
import type { Manifold, ManifoldToplevel } from "manifold-3d/manifold";
import { weld, type TriMesh } from "./mesh";

let loading: Promise<ManifoldToplevel> | null = null;

/** The Manifold module (loaded once). */
export function loadManifold(): Promise<ManifoldToplevel> {
  return (loading ??= (async () => {
    const Module = (await import("manifold-3d/manifold.js")).default;
    let wasm: ManifoldToplevel;
    if (typeof window === "undefined") wasm = await Module();
    else {
      const url = (await import("manifold-3d/manifold.wasm?url")).default;
      wasm = await Module({ locateFile: () => url });
    }
    wasm.setup();
    return wasm;
  })().catch((e) => {
    loading = null;
    throw e;
  }));
}

/** Result of building a solid: the solid (null when the mesh is not closed) and the reason. */
export interface SolidResult {
  solid: Manifold | null;
  status: string;
}

/** A Manifold solid of a triangle mesh (vertices welded first). Caller deletes it. */
export function toSolid(w: ManifoldToplevel, m: TriMesh, tol = 1e-5): SolidResult {
  const wm = weld(m, tol);
  if (!wm.indices.length) return { solid: null, status: "Empty" };
  const mesh = new w.Mesh({ numProp: 3, vertProperties: wm.positions, triVerts: wm.indices });
  mesh.merge();
  try {
    const solid = new w.Manifold(mesh);
    const st = solid.status();
    if (st !== "NoError") {
      solid.delete();
      return { solid: null, status: st };
    }
    return { solid, status: st };
  } catch (e) {
    return { solid: null, status: (e as Error).message || "NotManifold" };
  }
}

/** Union of solids (consumes them). */
export function unionAll(w: ManifoldToplevel, list: Manifold[]): Manifold {
  if (!list.length) return new w.Manifold(new w.Mesh({ numProp: 3, vertProperties: new Float32Array(0), triVerts: new Uint32Array(0) }));
  if (list.length === 1) return list[0];
  const u = w.Manifold.union(list);
  for (const s of list) s.delete();
  return u;
}

/** Triangle mesh of a solid. */
export function toMesh(s: Manifold): TriMesh {
  const m = s.getMesh();
  const n = m.numProp;
  const positions = new Float32Array((m.vertProperties.length / n) * 3);
  for (let i = 0, j = 0; i < m.vertProperties.length; i += n, j += 3) positions.set(m.vertProperties.subarray(i, i + 3), j);
  return { positions, indices: new Uint32Array(m.triVerts) };
}

export interface BooleanDiff {
  /** B − A: material present only in B. */
  added: TriMesh;
  /** A − B: material present only in A. */
  removed: TriMesh;
  addedVolume: number;
  removedVolume: number;
  volumeA: number;
  volumeB: number;
  /** Bodies that were not closed solids and were left out of the booleans. */
  skipped: { side: "A" | "B"; index: number; status: string }[];
}

/** Added / removed material between two versions (lists of world-space body meshes). */
export async function booleanDiff(a: TriMesh[], b: TriMesh[]): Promise<BooleanDiff> {
  const w = await loadManifold();
  const skipped: BooleanDiff["skipped"] = [];
  const solids = (list: TriMesh[], side: "A" | "B") => {
    const out: Manifold[] = [];
    list.forEach((m, index) => {
      const r = toSolid(w, m);
      if (r.solid) out.push(r.solid);
      else skipped.push({ side, index, status: r.status });
    });
    return unionAll(w, out);
  };
  const A = solids(a, "A"), B = solids(b, "B");
  const add = B.subtract(A), rem = A.subtract(B);
  const res: BooleanDiff = { added: toMesh(add), removed: toMesh(rem), addedVolume: add.volume(), removedVolume: rem.volume(), volumeA: A.volume(), volumeB: B.volume(), skipped };
  for (const s of [A, B, add, rem]) s.delete();
  return res;
}
