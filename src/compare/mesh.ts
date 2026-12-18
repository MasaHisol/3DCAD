// Triangle meshes of a compared version: the bodies of each component placed by its matrix,
// welded into one indexed mesh (shared vertices) so that Manifold sees closed solids.
import type { BodyMesh } from "../kernel/protocol";

export interface TriMesh {
  positions: Float32Array;
  indices: Uint32Array;
}

/** One placed body: its mesh and the column-major 4x4 matrix (part → model), if any. */
export interface PlacedBody {
  mesh: Pick<BodyMesh, "positions" | "indices">;
  matrix?: ArrayLike<number>;
}

/** Applies a column-major 4x4 matrix to the positions (a copy). */
export function transformPositions(p: ArrayLike<number>, m?: ArrayLike<number>): Float32Array {
  const out = new Float32Array(p.length);
  if (!m) {
    out.set(p);
    return out;
  }
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  return out;
}

/**
 * Merges vertices closer than `tol` (grid hashing on the rounded position: kernel tessellations
 * repeat the vertices of shared edges once per face). Degenerate triangles are dropped.
 */
export function weld(m: TriMesh, tol = 1e-5): TriMesh {
  const map = new Map<string, number>();
  const remap = new Uint32Array(m.positions.length / 3);
  const pos: number[] = [];
  const inv = 1 / tol;
  for (let v = 0; v < remap.length; v++) {
    const x = m.positions[v * 3], y = m.positions[v * 3 + 1], z = m.positions[v * 3 + 2];
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = pos.length / 3;
      map.set(key, id);
      pos.push(x, y, z);
    }
    remap[v] = id;
  }
  const idx: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = remap[m.indices[t]], b = remap[m.indices[t + 1]], c = remap[m.indices[t + 2]];
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(idx) };
}

/** Concatenates meshes into one (no welding). */
export function concat(list: TriMesh[]): TriMesh {
  let nv = 0, ni = 0;
  for (const m of list) (nv += m.positions.length), (ni += m.indices.length);
  const positions = new Float32Array(nv), indices = new Uint32Array(ni);
  let pv = 0, pi = 0;
  for (const m of list) {
    positions.set(m.positions, pv);
    for (let i = 0; i < m.indices.length; i++) indices[pi + i] = m.indices[i] + pv / 3;
    pv += m.positions.length;
    pi += m.indices.length;
  }
  return { positions, indices };
}

/** The placed bodies as one world-space mesh (each body welded on its own). */
export function placedMesh(bodies: PlacedBody[]): TriMesh {
  return concat(bodies.map((b) => weld({ positions: transformPositions(b.mesh.positions, b.matrix), indices: b.mesh.indices })));
}

/** Enclosed volume (divergence theorem; closed, outward-oriented meshes). */
export function meshVolume(m: TriMesh): number {
  const P = m.positions, I = m.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/** Axis-aligned bounds [min, max] of a position array. */
export function bounds(p: ArrayLike<number>): [[number, number, number], [number, number, number]] {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity], hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3)
    for (let k = 0; k < 3; k++) {
      if (p[i + k] < lo[k]) lo[k] = p[i + k];
      if (p[i + k] > hi[k]) hi[k] = p[i + k];
    }
  return [lo, hi];
}

/** A closed box mesh (outward triangles), for tests and placeholders. */
export function boxMesh(min: [number, number, number], max: [number, number, number]): TriMesh {
  const positions = new Float32Array(24);
  for (let i = 0; i < 8; i++) positions.set([i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]], i * 3);
  // faces -x +x -y +y -z +z, counter-clockwise seen from outside
  const q = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
  ];
  const indices = new Uint32Array(q.flatMap(([a, b, c, d]) => [a, b, c, a, c, d]));
  return { positions, indices };
}

/**
 * Splits triangles (1 → 4, shared edge midpoints) until no edge is longer than `maxEdge`, so a
 * per-vertex field (deviation colours) also samples the inside of large planar faces.
 * Stops at about `maxTris` triangles.
 */
export function subdivide(m: TriMesh, maxEdge: number, maxTris = 300000): TriMesh {
  const pos = Array.from(m.positions);
  let tris = Array.from(m.indices);
  const max2 = maxEdge * maxEdge;
  const mids = new Map<number, number>();
  const len2 = (a: number, b: number) => (pos[a * 3] - pos[b * 3]) ** 2 + (pos[a * 3 + 1] - pos[b * 3 + 1]) ** 2 + (pos[a * 3 + 2] - pos[b * 3 + 2]) ** 2;
  const mid = (a: number, b: number) => {
    const key = a < b ? a * 4194304 + b : b * 4194304 + a;
    let v = mids.get(key);
    if (v === undefined) {
      v = pos.length / 3;
      pos.push((pos[a * 3] + pos[b * 3]) / 2, (pos[a * 3 + 1] + pos[b * 3 + 1]) / 2, (pos[a * 3 + 2] + pos[b * 3 + 2]) / 2);
      mids.set(key, v);
    }
    return v;
  };
  for (let pass = 0; pass < 12; pass++) {
    const out: number[] = [];
    let split = false;
    for (let t = 0; t < tris.length; t += 3) {
      const a = tris[t], b = tris[t + 1], c = tris[t + 2];
      if (tris.length / 3 + out.length / 3 < maxTris && Math.max(len2(a, b), len2(b, c), len2(c, a)) > max2) {
        const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
        out.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
        split = true;
      } else out.push(a, b, c);
    }
    tris = out;
    if (!split) break;
  }
  return { positions: new Float32Array(pos), indices: new Uint32Array(tris) };
}
