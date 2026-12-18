// Saving markup that would otherwise be lost: the unsaved-markup prompt (used by
// confirmDiscard / opening another file), saving the markup with the document, and for
// non-native files viewed in the viewer mode (STEP, STL …) a small JSON sidecar
// "<file>.markup.json" that is loaded again when the same file is opened.
//   Desktop: written next to the viewed file / read from there (electron/main.cjs).
//   Browser: downloaded, and cached per file name in localStorage for automatic reload;
//            a downloaded sidecar can also be opened (drag & drop / open) to load it.

import type { App } from "../app";
import { confirmDialog, download, toast } from "../ui/dom";
import { loadMarkup, serializeMarkup } from "./model";
import type { MarkupFile, MarkupItem } from "./types";

export const SIDECAR_SUFFIX = ".markup.json";
const CACHE = "3dcad.markup.sidecar:";

export interface SidecarFile {
  format: "3dcad-markup";
  source: string;
  markup: MarkupFile;
}

export const sidecarName = (source: string) => `${source}${SIDECAR_SUFFIX}`;
export const isSidecarName = (name: string) => name.toLowerCase().endsWith(SIDECAR_SUFFIX);

export function sidecarJson(source: string, items: readonly MarkupItem[]): string {
  const f: SidecarFile = { format: "3dcad-markup", source, markup: serializeMarkup(items) };
  return JSON.stringify(f, null, 1);
}

/** Items of a sidecar file (null: not a markup sidecar). */
export function parseSidecar(text: string): { source: string; items: MarkupItem[] } | null {
  try {
    const j = JSON.parse(text) as Partial<SidecarFile>;
    if (j?.format !== "3dcad-markup") return null;
    return { source: typeof j.source === "string" ? j.source : "", items: loadMarkup(j.markup) };
  } catch {
    return null;
  }
}

interface DesktopSidecar {
  saveSidecar?: (name: string, json: string) => Promise<boolean>;
}
const desktop = () => (window as unknown as { desktop?: DesktopSidecar }).desktop;

function cacheSet(source: string, json: string) {
  try {
    localStorage.setItem(CACHE + source, json);
  } catch {
    /* storage unavailable */
  }
}
function cacheGet(source: string): string | null {
  try {
    return localStorage.getItem(CACHE + source);
  } catch {
    return null;
  }
}

/** Save the markup of a viewed non-native file as its sidecar. */
export async function saveSidecar(app: App): Promise<boolean> {
  const L = app.markup;
  const src = L.source;
  if (!src) return false;
  const json = sidecarJson(src, L.items());
  cacheSet(src, json);
  const d = desktop();
  if (d?.saveSidecar) {
    if (!(await d.saveSidecar(src, json))) return false;
  } else download(sidecarName(src), json, "application/json");
  L.dirty = false;
  toast(`マークアップを ${sidecarName(src)} に保存しました`, "ok");
  return true;
}

/** Viewed file opened: load its sidecar (given text from the desktop shell, or the browser cache). */
export function loadSidecarFor(app: App, source: string, text?: string | null): boolean {
  const t = text ?? cacheGet(source);
  const p = t ? parseSidecar(t) : null;
  if (!p || !p.items.length) return false;
  app.markup.replaceItems(p.items);
  toast(`マークアップ ${p.items.length} 件を読み込みました (${sidecarName(source)})`, "info");
  return true;
}

/** A sidecar file opened directly: load it onto the current model. */
export function openSidecarText(app: App, text: string): boolean {
  const p = parseSidecar(text);
  if (!p) return false;
  app.markup.replaceItems(p.items);
  if (p.source) app.markup.source ??= p.source;
  app.markup.dirty = false;
  toast(`マークアップ ${p.items.length} 件を読み込みました`, "ok");
  return true;
}

/** Save the markup: with the document (native files), else as a sidecar. */
export async function saveMarkup(app: App): Promise<boolean> {
  if (app.markup.source) return saveSidecar(app);
  await app.save();
  return !app.markup.dirty;
}

/**
 * Unsaved markup guard (normal and viewer mode): offer saving, else confirm discarding.
 * Returns false when the caller must not continue.
 */
export async function confirmMarkup(app: App): Promise<boolean> {
  const L = app.markup;
  if (!L?.dirty) return true;
  const where = L.source ? `「${sidecarName(L.source)}」として` : "ファイルと一緒に";
  if (await confirmDialog("マークアップが未保存です", `マークアップ (コメント・指摘) が保存されていません。${where}保存しますか?`, "保存")) {
    if (await saveMarkup(app)) return true;
  }
  if (!(await confirmDialog("マークアップの破棄", "保存されていないマークアップ (コメント・指摘) を破棄して続行しますか?", "破棄して続行"))) return false;
  L.dirty = false;
  return true;
}
