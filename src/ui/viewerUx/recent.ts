// Recent files of the viewer start screen (段階 3 閲覧 UX): the last opened files with a
// thumbnail, kept in IndexedDB (file contents up to 64 MB so they reopen without a dialog).
import type { App } from "../../app";
import { h } from "../dom";
import { ensureStyle } from "./common";

export interface RecentEntry {
  name: string;
  time: number;
  size: number;
  thumb: string;
  blob?: Blob;
}

const DB = "3dcad-viewer", STORE = "recent", MAX = 8, MAX_BLOB = 64 * 1024 * 1024;

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore(STORE, { keyPath: "name" });
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}

export async function listRecent(): Promise<RecentEntry[]> {
  try {
    const d = await db();
    const all = await new Promise<RecentEntry[]>((res, rej) => {
      const q = d.transaction(STORE).objectStore(STORE).getAll();
      q.onsuccess = () => res(q.result as RecentEntry[]);
      q.onerror = () => rej(q.error);
    });
    d.close();
    return all.sort((a, b) => b.time - a.time);
  } catch {
    return [];
  }
}

async function put(e: RecentEntry) {
  const d = await db();
  const old = (await listRecent()).filter((x) => x.name !== e.name).slice(MAX - 1);
  await new Promise<void>((res, rej) => {
    const tx = d.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    st.put(e);
    for (const o of old) st.delete(o.name);
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  d.close();
}

function drawLater(ctx: CanvasRenderingContext2D, c: HTMLCanvasElement, img: HTMLImageElement, fallback: string): string {
  if (!img.complete || !img.naturalWidth) return fallback;
  const k = Math.min(c.width / img.naturalWidth, c.height / img.naturalHeight);
  const w = img.naturalWidth * k, hh = img.naturalHeight * k;
  ctx.drawImage(img, (c.width - w) / 2, (c.height - hh) / 2, w, hh);
  return c.toDataURL("image/png");
}

/** Records an opened file (thumbnail from `embedded` when the file carries one, else the view). */
export async function rememberFile(app: App, f: File, embedded?: string) {
  try {
    // when the page is idle, render a quarter-resolution frame (no full-size PNG encode)
    await new Promise((r) => setTimeout(r, 300));
    await new Promise((r) => ("requestIdleCallback" in window ? requestIdleCallback(r, { timeout: 3000 }) : setTimeout(r, 500)));
    const url = embedded ?? app.vp.capture(Math.min(1, 360 / Math.max(1, app.vp.elW)));
    const thumb = await shrink(url);
    await put({ name: f.name, time: Date.now(), size: f.size, thumb, blob: f.size <= MAX_BLOB ? f : undefined });
  } catch {
    /* private mode / quota: the list is a convenience */
  }
}

async function shrink(url: string): Promise<string> {
  const img = new Image();
  await new Promise<void>((r) => ((img.onload = () => r()), (img.onerror = () => r()), (img.src = url)));
  const c = document.createElement("canvas");
  c.width = 320;
  c.height = 200;
  const ctx = c.getContext("2d");
  if (!ctx || !img.naturalWidth) return url;
  return drawLater(ctx, c, img, url);
}

let screen: HTMLElement | null = null;
export const startScreenShown = () => !!screen?.isConnected;
export const hideStartScreen = () => screen?.remove();

/** The viewer start screen: open button and the recent files with thumbnails. */
export async function showStartScreen(app: App) {
  ensureStyle();
  hideStartScreen();
  const list = await listRecent();
  const ago = (t: number) => new Date(t).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  screen = h(
    "div",
    { class: "vw-start" },
    h("h2", {}, "3DCAD Viewer"),
    h("button", { class: "vw-start-open", onClick: () => void app.viewer.pickAndOpen() }, "ファイルを開く… (Ctrl+O)"),
    list.length ? h("div", { class: "vw-recent-title" }, "最近使ったファイル") : h("div", { class: "vw-recent-title" }, "ファイルをここにドラッグ&ドロップしても開けます"),
    h(
      "div",
      { class: "vw-recent" },
      ...list.map((e) =>
        h(
          "button",
          {
            "data-name": e.name,
            title: e.blob ? `${e.name} を開く` : `${e.name} (大きいファイルは「ファイルを開く」から選び直してください)`,
            onClick: () => {
              if (e.blob) void app.viewer.open(new File([e.blob], e.name));
              else void app.viewer.pickAndOpen();
            },
          },
          e.thumb ? h("img", { src: e.thumb, alt: "" }) : h("span", { class: "ph" }),
          h("span", {}, e.name),
          h("small", {}, `${ago(e.time)} · ${(e.size / 1024).toFixed(0)} KB`),
        ),
      ),
    ),
  );
  app.vp.el.appendChild(screen);
}
