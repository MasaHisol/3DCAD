// 段階 3「1 ファイル HTML ビューア」: the data carried inside an exported .html file and its
// packing. Pure (no DOM): shared by the export (app) and the viewer runtime (src/htmlviewer/main.ts).
//
// File layout: <script id="hv-meta"> (clear JSON: title, expiry, encryption parameters) and
// <script id="hv-data"> (base64 of deflate-raw([u32 json length][JSON][mesh cache bytes]),
// AES-GCM encrypted with a PBKDF2-SHA256 key when a password is set).
import type { Vec3 } from "../core/types";
import type { MarkupItem } from "../markup/types";

export const HV_VERSION = 1;
/** PBKDF2 iterations (≥ 200k as required by the export spec). */
export const PBKDF2_ITERATIONS = 250_000;

export interface HvCamera {
  target: Vec3;
  quat: [number, number, number, number];
  height: number;
}

export interface HvView {
  id: string;
  name: string;
  camera: HvCamera;
  hidden: string[];
  transparent: string[];
  colors?: Record<string, string>;
  sections: { normal: Vec3; constant: number }[];
}

/** One displayed body: a mesh of the cache placed by an optional column-major matrix. */
export interface HvBody {
  name: string;
  mesh: number;
  matrix?: number[];
  color: string;
}

/** A viewed item (part body or assembly component) — the unit of hide / isolate / transparent. */
export interface HvItem {
  id: string;
  name: string;
  bodies: number[];
  /** Product-structure path (tree grouping). */
  path?: string[];
}

/** Annotation graphics captured from the app's 3D layers (PMI, measure notes). */
export interface HvAnnoLayer {
  lines: { color: string; pts: number[] }[];
  labels: { p: Vec3; text: string; color?: string }[];
}

export interface HvDoc {
  v: number;
  title: string;
  author: string;
  notes: string;
  created: string;
  /** "YYYY-MM-DD" (inclusive), checked against the viewer's clock. */
  expires?: string;
  kind: "part" | "assembly";
  allowMeasure: boolean;
  items: HvItem[];
  bodies: HvBody[];
  home: HvCamera;
  views: HvView[];
  pmi?: HvAnnoLayer;
  measureNotes?: HvAnnoLayer;
  markup?: MarkupItem[];
  drawings?: { name: string; svg: string }[];
}

/** Clear header (readable before the password is given). */
export interface HvMeta {
  v: number;
  title: string;
  expires?: string;
  enc?: { salt: string; iv: string; iter: number };
}

export interface HvOptions {
  title: string;
  author: string;
  notes: string;
  drawings: boolean;
  pmi: boolean;
  markup: boolean;
  measureNotes: boolean;
  allowMeasure: boolean;
  password: string;
  expires: string;
}

/** Drops what the export options exclude (the viewer then shows no tool for it). */
export function filterDoc(doc: HvDoc, o: Pick<HvOptions, "drawings" | "pmi" | "markup" | "measureNotes" | "allowMeasure">): HvDoc {
  const out: HvDoc = { ...doc, allowMeasure: o.allowMeasure };
  if (!o.drawings || !doc.drawings?.length) delete out.drawings;
  if (!o.pmi || !doc.pmi?.labels.length) delete out.pmi;
  if (!o.markup || !doc.markup?.length) delete out.markup;
  if (!o.measureNotes || !doc.measureNotes?.labels.length) delete out.measureNotes;
  return out;
}

/** Tools the viewer offers for a document. */
export function viewerFeatures(doc: HvDoc) {
  return { measure: doc.allowMeasure === true, pmi: !!doc.pmi, notes: !!doc.measureNotes, markup: !!doc.markup, drawings: !!doc.drawings, views: doc.views.length > 0 };
}

/** True once the expiry date (inclusive, local time) has passed. */
export function isExpired(expires: string | undefined, now = new Date()): boolean {
  if (!expires) return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(expires);
  if (!m) return false;
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1, 0, 0, 0, 0);
  return now.getTime() >= end.getTime();
}

// ------------------------------------------------------------ bytes ---

export function toBase64(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromBase64(s: string): Uint8Array {
  const b = atob(s.replace(/\s+/g, ""));
  const u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}

async function pipe(u: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([u as BlobPart]).stream().pipeThrough(t);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export const deflate = (u: Uint8Array) => pipe(u, new CompressionStream("deflate-raw"));
export const inflate = (u: Uint8Array) => pipe(u, new DecompressionStream("deflate-raw"));

/** [u32 json length][json][binary], compressed. */
export async function packPayload(doc: HvDoc, bin: Uint8Array): Promise<Uint8Array> {
  const j = new TextEncoder().encode(JSON.stringify(doc));
  const out = new Uint8Array(4 + j.length + bin.length);
  new DataView(out.buffer).setUint32(0, j.length, true);
  out.set(j, 4);
  out.set(bin, 4 + j.length);
  return deflate(out);
}

export async function unpackPayload(bytes: Uint8Array): Promise<{ doc: HvDoc; bin: Uint8Array }> {
  const u = await inflate(bytes);
  const n = new DataView(u.buffer, u.byteOffset, u.byteLength).getUint32(0, true);
  if (4 + n > u.length) throw new Error("データが壊れています");
  const doc = JSON.parse(new TextDecoder().decode(u.subarray(4, 4 + n))) as HvDoc;
  return { doc, bin: u.slice(4 + n) };
}

// ------------------------------------------------------------ crypto ---

async function keyFor(password: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function encryptBytes(data: Uint8Array, password: string, iter = PBKDF2_ITERATIONS): Promise<{ enc: NonNullable<HvMeta["enc"]>; data: Uint8Array }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt, iter);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, data as BufferSource));
  return { enc: { salt: toBase64(salt), iv: toBase64(iv), iter }, data: ct };
}

/** Throws on a wrong password (the AES-GCM tag does not verify). */
export async function decryptBytes(data: Uint8Array, password: string, enc: NonNullable<HvMeta["enc"]>): Promise<Uint8Array> {
  const key = await keyFor(password, fromBase64(enc.salt), enc.iter);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(enc.iv) as BufferSource }, key, data as BufferSource));
  } catch {
    throw new Error("パスワードが違います");
  }
}

/** Packs (and encrypts) a document: the clear header and the base64 data block. */
export async function sealDocument(doc: HvDoc, bin: Uint8Array, password = ""): Promise<{ meta: HvMeta; data: string }> {
  const packed = await packPayload(doc, bin);
  const meta: HvMeta = { v: HV_VERSION, title: doc.title, ...(doc.expires ? { expires: doc.expires } : {}) };
  if (!password) return { meta, data: toBase64(packed) };
  const e = await encryptBytes(packed, password);
  return { meta: { ...meta, enc: e.enc }, data: toBase64(e.data) };
}

export async function openDocument(meta: HvMeta, data: string, password = ""): Promise<{ doc: HvDoc; bin: Uint8Array }> {
  let bytes = fromBase64(data);
  if (meta.enc) bytes = await decryptBytes(bytes, password, meta.enc);
  return unpackPayload(bytes);
}

// ------------------------------------------------------------ html ---

/** No network: everything is inline (the runtime itself runs from a blob: URL). */
export const HV_CSP = "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'";

const escHtml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

/** The whole file. `runtime` is the base64 of the deflate-raw compressed viewer script. */
export function buildHtml(runtime: string, meta: HvMeta, data: string): string {
  const metaJson = JSON.stringify(meta).replace(/</g, "\\u003c");
  const loader = `(async()=>{try{const b=atob(document.getElementById("hv-rt").textContent.trim());const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);const t=await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();const e=document.createElement("script");e.src=URL.createObjectURL(new Blob([t],{type:"text/javascript"}));document.body.append(e)}catch(x){document.getElementById("hv-boot").textContent="このブラウザでは表示できません: "+x}})()`;
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${HV_CSP}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="generator" content="3DCAD Studio HTML viewer">
<title>${escHtml(meta.title)}</title>
<style>html,body{margin:0;height:100%;font:13px system-ui,"Segoe UI","Hiragino Sans","Yu Gothic UI",sans-serif;background:#eef1f5;color:#1f2933}#hv-boot{padding:40px;text-align:center;color:#52606d}</style>
</head><body><div id="hv-boot">読み込み中…</div>
<script type="application/json" id="hv-meta">${metaJson}</script>
<script type="application/octet-stream" id="hv-data">${data}</script>
<script type="application/octet-stream" id="hv-rt">${runtime}</script>
<script>${loader}</script>
</body></html>
`;
}
