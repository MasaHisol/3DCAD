// ZIP reader / writer (file format v2, 3MF / OPC packages).
// DEFLATE uses the platform CompressionStream / DecompressionStream ("deflate-raw");
// where it is missing the writer stores entries uncompressed. The reader is
// tolerant: a damaged entry is reported and skipped, and when the central
// directory is missing (truncated file) the local headers are scanned instead.

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(d: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const hasStreams = () => typeof CompressionStream !== "undefined" && typeof DecompressionStream !== "undefined";

async function pipe(data: Uint8Array, ts: { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }): Promise<Uint8Array> {
  const w = ts.writable.getWriter();
  void w.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  void w.close().catch(() => {});
  return new Uint8Array(await new Response(ts.readable as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer());
}

export const deflateRaw = (d: Uint8Array) => pipe(d, new CompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
export const inflateRaw = (d: Uint8Array) => pipe(d, new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);

export interface ZipInput {
  name: string;
  data: Uint8Array;
  /** Compress (DEFLATE) when the platform can; default true. Already compressed data (PNG) should pass false. */
  compress?: boolean;
}

function concat(all: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(all.reduce((s, x) => s + x.length, 0));
  let p = 0;
  for (const a of all) {
    out.set(a, p);
    p += a.length;
  }
  return out;
}

interface Packed {
  nb: Uint8Array;
  method: number;
  crc: number;
  size: number;
  body: Uint8Array;
}

function assemble(items: Packed[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const it of items) {
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(6, 0x0800, true); // UTF-8 names
    lh.setUint16(8, it.method, true);
    lh.setUint32(14, it.crc, true);
    lh.setUint32(18, it.body.length, true);
    lh.setUint32(22, it.size, true);
    lh.setUint16(26, it.nb.length, true);
    parts.push(new Uint8Array(lh.buffer), it.nb, it.body);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true);
    ch.setUint16(4, 20, true);
    ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true);
    ch.setUint16(10, it.method, true);
    ch.setUint32(16, it.crc, true);
    ch.setUint32(20, it.body.length, true);
    ch.setUint32(24, it.size, true);
    ch.setUint16(28, it.nb.length, true);
    ch.setUint32(42, offset, true);
    central.push(new Uint8Array(ch.buffer), it.nb);
    offset += 30 + it.nb.length + it.body.length;
  }
  const cdSize = central.reduce((s, x) => s + x.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, items.length, true);
  end.setUint16(10, items.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  return concat([...parts, ...central, new Uint8Array(end.buffer)]);
}

/** Uncompressed ZIP writer (synchronous; 3MF / OPC packages). */
export function zipStore(files: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder();
  return assemble(files.map(([name, data]) => ({ nb: enc.encode(name), method: 0, crc: crc32(data), size: data.length, body: data })));
}

/** ZIP writer with DEFLATE (falls back to stored entries without CompressionStream). */
export async function zipWrite(files: ZipInput[]): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const can = hasStreams();
  const items: Packed[] = [];
  for (const f of files) {
    let body = f.data, method = 0;
    if (can && f.compress !== false && f.data.length > 64) {
      const z = await deflateRaw(f.data);
      if (z.length < f.data.length) (body = z), (method = 8);
    }
    items.push({ nb: enc.encode(f.name), method, crc: crc32(f.data), size: f.data.length, body });
  }
  return assemble(items);
}

export interface ZipReadResult {
  entries: Map<string, Uint8Array>;
  /** Problems found (damaged entries, missing directory); the readable entries are still returned. */
  errors: string[];
}

/** True when the bytes start like a ZIP archive. */
export function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6);
}

interface Loc {
  name: string;
  method: number;
  crc: number;
  csize: number;
  size: number;
  offset: number;
}

function centralDirectory(b: Uint8Array, dv: DataView, dec: TextDecoder): Loc[] | null {
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) !== 0x06054b50) continue;
    const n = dv.getUint16(i + 10, true);
    let p = dv.getUint32(i + 16, true);
    const out: Loc[] = [];
    for (let k = 0; k < n; k++) {
      if (p + 46 > b.length || dv.getUint32(p, true) !== 0x02014b50) return null;
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      out.push({ name: dec.decode(b.subarray(p + 46, p + 46 + nl)), method: dv.getUint16(p + 10, true), crc: dv.getUint32(p + 16, true), csize: dv.getUint32(p + 20, true), size: dv.getUint32(p + 24, true), offset: dv.getUint32(p + 42, true) });
      p += 46 + nl + xl + cl;
    }
    return out;
  }
  return null;
}

/** Local headers in order (used when the central directory is missing or damaged). */
function scanLocal(b: Uint8Array, dv: DataView, dec: TextDecoder): Loc[] {
  const out: Loc[] = [];
  let p = 0;
  while (p + 30 <= b.length && dv.getUint32(p, true) === 0x04034b50) {
    const nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true);
    const csize = dv.getUint32(p + 18, true);
    out.push({ name: dec.decode(b.subarray(p + 30, p + 30 + nl)), method: dv.getUint16(p + 8, true), crc: dv.getUint32(p + 14, true), csize, size: dv.getUint32(p + 22, true), offset: p });
    p += 30 + nl + xl + csize;
  }
  return out;
}

/** Reads every entry it can; damaged entries (CRC, truncation, bad DEFLATE) are skipped and reported. */
export async function zipRead(b: Uint8Array): Promise<ZipReadResult> {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const dec = new TextDecoder();
  const errors: string[] = [];
  let locs = centralDirectory(b, dv, dec);
  if (!locs) {
    errors.push("中央ディレクトリが見つかりません (ファイルが途中で切れている可能性があります)");
    locs = scanLocal(b, dv, dec);
  }
  const entries = new Map<string, Uint8Array>();
  for (const l of locs) {
    try {
      if (l.offset + 30 > b.length || dv.getUint32(l.offset, true) !== 0x04034b50) throw new Error("ヘッダが壊れています");
      const start = l.offset + 30 + dv.getUint16(l.offset + 26, true) + dv.getUint16(l.offset + 28, true);
      if (start + l.csize > b.length) throw new Error("データが途中で切れています");
      const raw = b.subarray(start, start + l.csize);
      let data: Uint8Array;
      if (l.method === 0) data = raw.slice();
      else if (l.method === 8) {
        if (!hasStreams()) throw new Error("この環境では圧縮データを展開できません");
        data = await inflateRaw(raw);
      } else throw new Error(`未対応の圧縮方式 ${l.method}`);
      if (data.length !== l.size || crc32(data) !== l.crc) throw new Error("チェックサムが一致しません");
      entries.set(l.name, data);
    } catch (e) {
      errors.push(`${l.name}: ${(e as Error).message}`);
    }
  }
  return { entries, errors };
}
