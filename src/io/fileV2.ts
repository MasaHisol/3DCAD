// File format v2 (.3dcp / .3dca): one ZIP archive holding
//   manifest.json   format / app version, kind, dates, units, per-entry CRC and size
//   document.json   the document JSON (as v1 files held it; PMI / measure notes inside)
//   meshes/<id>.bin cached display meshes, keyed by the part's content hash and the
//                   tessellation version (stale caches are ignored on open)
//   thumbnail.png   view of the model when saved
//   markup/…        reserved for markup (any named entries, read / written via DocEntries)
// v1 files (plain JSON) are still read forever: openDocumentBytes() detects by content.
import pkg from "../../package.json";
import { crc32, isZip, zipRead, zipWrite, type ZipInput } from "./zip";
import { decodeMeshes, encodeMeshes } from "./meshCodec";
import type { BodyMesh } from "../kernel/protocol";

export const FORMAT_V2 = "3dcad-archive";
export const FORMAT_VERSION = 2;
export const APP_VERSION: string = pkg.version;
export type DocKind = "part" | "assembly";

export interface MeshCacheRef {
  /** "main" for a part file, the part id inside an assembly. */
  id: string;
  /** Content hash of the part's modelling data (contentHash). */
  hash: string;
  /** Tessellation / kernel version that made the mesh (MESH_CACHE_VERSION). */
  version: string;
  entry: string;
}

export interface Manifest {
  format: typeof FORMAT_V2;
  formatVersion: number;
  appVersion: string;
  kind: DocKind;
  name: string;
  created: string;
  modified: string;
  units: "mm";
  meshes: MeshCacheRef[];
  thumbnail?: string;
  /** Checksums of every other entry (the ZIP CRC is checked as well). */
  entries: Record<string, { size: number; crc32: number }>;
}

/** Arbitrary named entries kept with a document (markup/…, notes); preserved across open / save. */
export class DocEntries {
  private map = new Map<string, Uint8Array>();
  static readonly RESERVED = new Set(["manifest.json", "document.json", "thumbnail.png"]);

  private check(name: string) {
    if (!name || name.startsWith("/") || name.includes("..") || DocEntries.RESERVED.has(name) || name.startsWith("meshes/")) throw new Error(`予約済みまたは不正なエントリ名です: ${name}`);
  }
  list(prefix = ""): string[] {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
  get(name: string): Uint8Array | undefined {
    return this.map.get(name);
  }
  getText(name: string): string | undefined {
    const b = this.map.get(name);
    return b && new TextDecoder().decode(b);
  }
  getJSON<T>(name: string): T | undefined {
    const t = this.getText(name);
    return t === undefined ? undefined : (JSON.parse(t) as T);
  }
  set(name: string, data: Uint8Array | string | object) {
    this.check(name);
    this.map.set(name, data instanceof Uint8Array ? data : new TextEncoder().encode(typeof data === "string" ? data : JSON.stringify(data)));
  }
  delete(name: string) {
    this.map.delete(name);
  }
  clear() {
    this.map.clear();
  }
  get size() {
    return this.map.size;
  }
}

/** Stable short hash of modelling content (cache keys). */
export function contentHash(s: string): string {
  return `${crc32(new TextEncoder().encode(s)).toString(16)}-${s.length}`;
}

export interface WriteInput {
  kind: DocKind;
  name: string;
  doc: unknown;
  meshes?: { id: string; hash: string; version: string; bodies: BodyMesh[] }[];
  thumbnail?: Uint8Array;
  entries?: DocEntries;
  created?: string;
  now?: Date;
}

export async function writeArchive(w: WriteInput): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const files: ZipInput[] = [{ name: "document.json", data: enc.encode(JSON.stringify(w.doc)) }];
  const meshes: MeshCacheRef[] = [];
  for (const m of w.meshes ?? []) {
    if (!m.bodies.length) continue;
    const entry = `meshes/${m.id.replace(/[^\w.-]/g, "_")}.bin`;
    files.push({ name: entry, data: encodeMeshes(m.bodies) });
    meshes.push({ id: m.id, hash: m.hash, version: m.version, entry });
  }
  if (w.thumbnail) files.push({ name: "thumbnail.png", data: w.thumbnail, compress: false });
  for (const n of w.entries?.list() ?? []) files.push({ name: n, data: w.entries!.get(n)! });
  const now = (w.now ?? new Date()).toISOString();
  const manifest: Manifest = {
    format: FORMAT_V2,
    formatVersion: FORMAT_VERSION,
    appVersion: APP_VERSION,
    kind: w.kind,
    name: w.name,
    created: w.created ?? now,
    modified: now,
    units: "mm",
    meshes,
    ...(w.thumbnail ? { thumbnail: "thumbnail.png" } : {}),
    entries: Object.fromEntries(files.map((f) => [f.name, { size: f.data.length, crc32: crc32(f.data) }])),
  };
  return zipWrite([{ name: "manifest.json", data: enc.encode(JSON.stringify(manifest, null, 1)) }, ...files]);
}

export interface OpenResult {
  /** 1: plain JSON (old files), 2: archive. */
  version: 1 | 2;
  kind: DocKind;
  doc: unknown;
  manifest?: Manifest;
  /** Cached display meshes that decoded (still to be matched against hash / version by the caller). */
  meshes: (MeshCacheRef & { bodies: BodyMesh[] })[];
  thumbnail?: Uint8Array;
  entries: DocEntries;
  /** Damaged or missing parts of the archive (the document opened anyway when possible). */
  problems: string[];
}

const kindOf = (doc: unknown): DocKind => ((doc as { format?: string })?.format === "3dcad-assembly" ? "assembly" : "part");

/** Opens a v1 (JSON) or v2 (archive) file. Throws only when the document itself cannot be read. */
export async function openDocumentBytes(bytes: Uint8Array): Promise<OpenResult> {
  if (!isZip(bytes)) {
    const doc = JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/, "")) as unknown;
    return { version: 1, kind: kindOf(doc), doc, meshes: [], entries: new DocEntries(), problems: [] };
  }
  const { entries, errors } = await zipRead(bytes);
  const problems = [...errors];
  const dec = new TextDecoder();
  let manifest: Manifest | undefined;
  try {
    const m = entries.get("manifest.json");
    if (m) manifest = JSON.parse(dec.decode(m)) as Manifest;
    else problems.push("manifest.json がありません");
  } catch {
    problems.push("manifest.json が壊れています");
  }
  if (manifest && manifest.formatVersion > FORMAT_VERSION) problems.push(`新しい形式 (v${manifest.formatVersion}, ${manifest.appVersion}) のファイルです。一部の情報が失われる可能性があります`);
  // per-entry checksums of the manifest (a second check on top of the ZIP CRC)
  for (const [name, e] of Object.entries(manifest?.entries ?? {})) {
    const d = entries.get(name);
    if (!d) continue;
    if (d.length !== e.size || crc32(d) !== e.crc32) {
      problems.push(`${name}: チェックサムが一致しません`);
      entries.delete(name);
    }
  }
  const docBytes = entries.get("document.json");
  if (!docBytes) throw new Error(["document.json を読み込めません", ...problems].join(" / "));
  const doc = JSON.parse(dec.decode(docBytes)) as unknown;
  const meshes: OpenResult["meshes"] = [];
  for (const r of manifest?.meshes ?? []) {
    const d = entries.get(r.entry);
    if (!d) continue;
    try {
      meshes.push({ ...r, bodies: decodeMeshes(d) });
    } catch (e) {
      problems.push(`${r.entry}: ${(e as Error).message}`);
    }
  }
  const extra = new DocEntries();
  for (const [name, d] of entries) if (!DocEntries.RESERVED.has(name) && !name.startsWith("meshes/")) extra.set(name, d);
  return { version: 2, kind: manifest?.kind ?? kindOf(doc), doc, manifest, meshes, thumbnail: entries.get("thumbnail.png"), entries: extra, problems };
}

/** Cached meshes usable for `id`: same content hash and the current tessellation version. */
export function usableMeshes(r: Pick<OpenResult, "meshes">, id: string, hash: string, version: string): BodyMesh[] | undefined {
  const m = r.meshes.find((x) => x.id === id);
  return m && m.hash === hash && m.version === version && m.bodies.length ? m.bodies : undefined;
}
