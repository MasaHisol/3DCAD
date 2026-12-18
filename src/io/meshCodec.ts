// Binary codec of display meshes (BodyMesh[]) for the v2 file's mesh cache:
// [u32 header length][header JSON][padding to 4][typed array data...].
import type { BodyMesh } from "../kernel/protocol";

const ARRAYS = {
  positions: Float32Array,
  normals: Float32Array,
  indices: Uint32Array,
  faceRanges: Int32Array,
  edgePositions: Float32Array,
  edgeRanges: Int32Array,
} as const;
type ArrayKey = keyof typeof ARRAYS;
const KEYS = Object.keys(ARRAYS) as ArrayKey[];

export function encodeMeshes(bodies: BodyMesh[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let off = 0;
  const head = bodies.map((b) => {
    const meta: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(b)) if (!(KEYS as string[]).includes(k)) meta[k] = v;
    const arrays: Record<string, [number, number]> = {};
    for (const k of KEYS) {
      const a = b[k];
      const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      arrays[k] = [off, a.length];
      chunks.push(bytes);
      off += bytes.length; // every element is 4 bytes: stays aligned
    }
    return { meta, arrays };
  });
  const hj = new TextEncoder().encode(JSON.stringify(head));
  const hl = (hj.length + 3) & ~3;
  const out = new Uint8Array(4 + hl + off);
  new DataView(out.buffer).setUint32(0, hj.length, true);
  out.set(hj, 4);
  let p = 4 + hl;
  for (const c of chunks) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

export function decodeMeshes(data: Uint8Array): BodyMesh[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const hlen = dv.getUint32(0, true);
  if (4 + hlen > data.length) throw new Error("メッシュ キャッシュが壊れています");
  const head = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + hlen))) as { meta: Record<string, unknown>; arrays: Record<ArrayKey, [number, number]> }[];
  const base = 4 + ((hlen + 3) & ~3);
  // copy into an aligned buffer (the entry may sit at any offset)
  const buf = data.slice(base).buffer;
  return head.map((h) => {
    const b = { ...h.meta } as Record<string, unknown>;
    for (const k of KEYS) {
      const [o, n] = h.arrays[k];
      if (o + n * 4 > buf.byteLength) throw new Error("メッシュ キャッシュが壊れています");
      b[k] = new ARRAYS[k](buf, o, n);
    }
    return b as unknown as BodyMesh;
  });
}
