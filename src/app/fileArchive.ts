// File format v2 glue: building the archive of the current document (with its
// display meshes and a thumbnail), opening v1 / v2 files with the cached-mesh
// preview, and writing files (atomic on the desktop app, download in the browser).
import type { App } from "../app";
import type { PartDocument } from "../core/types";
import type { AssemblyDocument } from "../assembly/types";
import { contentHash, openDocumentBytes, usableMeshes, writeArchive, type OpenResult } from "../io/fileV2";
import { MESH_CACHE_VERSION } from "../kernel/tessellation";
import { validatePart } from "../core/validate";
import { download } from "../ui/dom";

/** Content hash of what a part's display depends on (same source as the assembly part hash). */
export function partMeshKey(d: Pick<PartDocument, "features" | "params"> & { endOfPart?: unknown }): string {
  return contentHash(JSON.stringify([d.features, d.params, d.endOfPart]));
}

/** Small PNG of the current view (stored as thumbnail.png). */
export function thumbnailPng(app: App): Uint8Array | undefined {
  try {
    const url = app.vp.capture(0.35);
    const b64 = url.slice(url.indexOf(",") + 1);
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/** Created date of the opened file, kept on save (per file name). */
const created = new Map<string, string>();

export async function partArchive(app: App, name: string): Promise<Uint8Array> {
  const doc = app.store.doc;
  const shown = [...app.bodies, ...app.surfaces];
  const fresh = !app.cachedPreview && app.meshKey === partMeshKey(doc) && shown.length > 0;
  return writeArchive({
    kind: "part",
    name: doc.name,
    doc,
    meshes: fresh ? [{ id: "main", hash: app.meshKey, version: MESH_CACHE_VERSION, bodies: shown }] : [],
    thumbnail: thumbnailPng(app),
    entries: app.docEntries,
    created: created.get(name),
  });
}

export async function assemblyArchive(app: App, name: string): Promise<Uint8Array> {
  return writeArchive({
    kind: "assembly",
    name: app.asm.doc.name,
    doc: app.asm.doc,
    meshes: app.asm.meshSnapshot().map((m) => ({ ...m, version: MESH_CACHE_VERSION })),
    thumbnail: thumbnailPng(app),
    entries: app.docEntries,
    created: created.get(name),
  });
}

// ------------------------------------------------------------------ writing ---

interface SaveBridge {
  saveFile?(name: string, data: Uint8Array, path?: string): Promise<string | null>;
}
/** Paths on disk of the files opened / saved in the desktop app (by file name). */
const paths = new Map<string, string>();
export const rememberPath = (name: string, path: string) => paths.set(name, path);

/** Writes a file: desktop app → atomic write (temp file + rename); browser → download. False when cancelled. */
export async function writeFile(name: string, data: Uint8Array, type: string): Promise<boolean> {
  const bridge = (window as unknown as { desktop?: SaveBridge }).desktop;
  if (bridge?.saveFile) {
    const p = await bridge.saveFile(name, data, paths.get(name));
    if (!p) return false;
    paths.set(name, p);
    return true;
  }
  download(name, data as BlobPart, type);
  return true;
}

// ------------------------------------------------------------------ opening ---

/** Opens a .3dcp / .3dca (v1 JSON or v2 archive). Returns the open result for reporting. */
export async function openNative(app: App, f: File): Promise<OpenResult> {
  const t0 = performance.now();
  const r = await openDocumentBytes(new Uint8Array(await f.arrayBuffer()));
  if (r.manifest) created.set(f.name, r.manifest.created);
  app.docEntries = r.entries;
  if (r.kind === "assembly") {
    app.asm.fileMeshes.clear();
    for (const m of r.meshes) if (m.version === MESH_CACHE_VERSION) app.asm.fileMeshes.set(m.id, { hash: m.hash, bodies: m.bodies });
    app.loadAssembly(r.doc as AssemblyDocument, f.name);
  } else {
    const { doc, warnings } = validatePart(r.doc);
    app.reportRepairs(warnings);
    app.leaveAssembly();
    app.resetForLoad();
    app.store.load(doc);
    app.store.fileHandleName = f.name;
    app.firstFit = true;
    app.vp.setStandardView([1, 1, 1], false);
    const cached = usableMeshes(r, "main", partMeshKey(doc), MESH_CACHE_VERSION);
    if (cached) {
      // show the model right away; the kernel rebuild (scheduled by load) replaces it
      app.bodies = cached.filter((b) => !b.surface);
      app.surfaces = cached.filter((b) => !!b.surface);
      app.pickBodies = cached;
      app.vp.setBodies(cached, undefined, cached.some((b) => b.color) ? cached.map((b) => b.color) : undefined);
      app.vp.setMaterialColor(doc.material.color);
      app.vp.fitAll(false);
      app.cachedPreview = true;
      app.cachedPreviewGen = app.store.generation;
    }
  }
  app.lastOpen = { version: r.version, ms: performance.now() - t0, cachedMeshes: r.meshes.length, problems: r.problems, ...(r.thumbnail ? { thumbnail: r.thumbnail } : {}) };
  return r;
}
