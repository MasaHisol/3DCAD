// Viewer tools (段階 3 閲覧 UX): zoom to selection, image to the clipboard, presentation
// (full-screen) mode, the quick view bar and the keyboard cheat sheet.
import * as THREE from "three";
import type { App } from "../../app";
import type { Vec3 } from "../../core/types";
import { COMMAND_DEFS, getCommandDef, runCommand } from "../../commands/registry";
import { h, toast } from "../dom";
import { bodyBox, ensureStyle, fitBox, selectedBodyIndices } from "./common";

export function fitSelection(app: App) {
  const idx = selectedBodyIndices(app);
  if (!idx.length) return void toast("ズームする部品を選択してください (なにも選択していないときは「全体表示」)", "info");
  const box = new THREE.Box3();
  for (const i of idx) bodyBox(app.vp.bodies[i], box);
  fitBox(app, box);
}

/** Copies the current view as PNG to the clipboard (falls back to a download). */
export async function copyImage(app: App): Promise<boolean> {
  const url = app.vp.screenshot();
  try {
    const blob = await (await fetch(url)).blob();
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    toast("ビューの画像をクリップボードにコピーしました", "ok", 2000);
    return true;
  } catch {
    const a = h("a", { href: url, download: `${app.store.doc.name || "view"}.png` });
    a.click();
    toast("クリップボードを使えないため、画像をダウンロードしました", "info");
    return false;
  }
}

// ------------------------------------------------------------ presentation ---

export const presenting = () => document.documentElement.classList.contains("viewer-present");

export function togglePresentation(app: App, on = !presenting()) {
  ensureStyle();
  document.documentElement.classList.toggle("viewer-present", on);
  if (on) {
    void document.documentElement.requestFullscreen?.().catch(() => {});
    toast("プレゼンテーション モード: Esc で終了します", "info", 1800);
  } else if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  window.dispatchEvent(new Event("resize"));
  app.vp.invalidate();
}

// ------------------------------------------------------------ view bar ---

const STD_VIEWS: { key: string; label: string; dir: Vec3; up?: Vec3 }[] = [
  { key: "1", label: "前", dir: [0, 0, 1] },
  { key: "2", label: "後", dir: [0, 0, -1] },
  { key: "3", label: "上", dir: [0, 1, 0], up: [0, 0, -1] },
  { key: "4", label: "下", dir: [0, -1, 0], up: [0, 0, 1] },
  { key: "5", label: "右", dir: [1, 0, 0] },
  { key: "6", label: "左", dir: [-1, 0, 0] },
  { key: "7", label: "等角", dir: [1, 1, 1] },
];

export function standardView(app: App, key: string): boolean {
  const v = STD_VIEWS.find((x) => x.key === key);
  if (!v) return false;
  app.vp.setStandardView(v.dir, true, v.up);
  return true;
}

let bar: HTMLElement | null = null;
export const viewBarShown = () => !!bar?.isConnected;

export function toggleViewBar(app: App, on = !viewBarShown()) {
  ensureStyle();
  if (!on) return void bar?.remove();
  if (viewBarShown()) return;
  const btn = (label: string, title: string, run: () => void, cls = "") => h("button", { class: `vwb-btn ${cls}`, title, onClick: run }, label);
  bar = h(
    "div",
    { class: "vw-viewbar", role: "toolbar", "aria-label": "ビュー" },
    ...STD_VIEWS.map((v) => btn(v.label, `${v.label} ビュー (${v.key})`, () => standardView(app, v.key))),
    h("span", { class: "vwb-sep" }),
    btn("選択", "選択部分にズーム (F)", () => fitSelection(app)),
    btn("全体", "全体表示 (Home)", () => app.vp.fitAll()),
    btn("断面", "断面図のオン / オフ", () => app.toggleSectionView(), "vwb-section"),
    btn("保存ビュー", "表示状態 (名前を付けたビュー) の保存と呼び出し", () =>
      app.env === "assembly" ? runCommand(app, getCommandDef("asm-views")!) : void import("../hiddenPanel").then((m) => m.openViewStates(app)),
    ),
  );
  app.vp.el.appendChild(bar);
}

// ------------------------------------------------------------ cheat sheet ---

const NAV_KEYS: [string, string][] = [
  ["Alt + 左ドラッグ / Shift + 中ボタン", "オービット (カーソル下の点まわり)"],
  ["中ボタン ドラッグ", "パン"],
  ["ホイール", "カーソル位置にズーム"],
  ["1 – 7", "前 / 後 / 上 / 下 / 右 / 左 / 等角 ビュー"],
  ["W A S D / Q E (ウォーク中)", "前後左右 / 下降・上昇 (Shift で速く)"],
  ["Esc", "コマンド・ウォーク・プレゼンテーションの終了"],
];

export function openCheatSheet(app: App) {
  ensureStyle();
  document.querySelector(".vw-keys-back")?.remove();
  const rows = COMMAND_DEFS.filter((d) => d.viewer && d.shortcut).map((d): [string, string] => [d.shortcut!, d.label]);
  const table = (title: string, r: [string, string][]) =>
    h("section", {}, h("h3", {}, title), h("table", { class: "kv" }, ...r.map(([k, v]) => h("tr", {}, h("th", {}, h("kbd", {}, k)), h("td", {}, v)))));
  const close = () => back.remove();
  const back = h(
    "div",
    { class: "vw-keys-back", onClick: (e: MouseEvent) => e.target === back && close() },
    h("div", { class: "vw-keys", role: "dialog", "aria-label": "閲覧モードのショートカット" }, h("button", { class: "vw-keys-x", title: "閉じる (Esc)", onClick: close }, "×"), h("h2", {}, "閲覧モードのショートカット"), table("マウス・ナビゲーション", NAV_KEYS), table("コマンド", rows)),
  );
  document.body.appendChild(back);
  void app;
}
