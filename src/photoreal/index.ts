// 写真調レンダリング: command entry and panel (loaded on demand).
import * as THREE from "three";
import type { App } from "../app";
import { floatPanel } from "../ui/bomPanel";
import { download, h, toast } from "../ui/dom";
import { ENV_PRESETS, MATERIAL_PRESETS, presetOfMaterial, type EnvPreset, type MaterialPreset } from "./presets";
import { PhotorealSession, webgl2Available, type RenderBody } from "./session";
import { setPhotorealState } from "./state";

let current: { session: PhotorealSession; panel: HTMLElement; off: () => void } | null = null;

export const RESOLUTIONS: { label: string; w: number; h: number }[] = [
  { label: "画面の 2 倍", w: 0, h: 0 },
  { label: "フル HD (1920 × 1080)", w: 1920, h: 1080 },
  { label: "4K (3840 × 2160)", w: 3840, h: 2160 },
];
let resolution = 2;

/** The visible bodies of the viewport with colours and material presets. */
function renderBodies(app: App): RenderBody[] {
  const out: RenderBody[] = [];
  const matName = app.env === "part" ? app.store.doc.material.name : undefined;
  app.vp.bodies.forEach((b, i) => {
    if (!app.vp.isBodyOn(i) || !b.data.indices.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(b.data.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(b.data.normals, 3));
    g.setIndex(new THREE.BufferAttribute(b.data.indices, 1));
    const color = `#${app.vp.materialFor(i).color.getHexString()}`;
    out.push({ name: b.data.name || `ボディ ${i + 1}`, geometry: g, matrix: b.matrix?.clone() ?? new THREE.Matrix4(), color, preset: presetOfMaterial(matName, color) });
  });
  return out;
}

export function openPhotoreal(app: App) {
  if (current) return closePhotoreal(app);
  if (!webgl2Available()) return void toast("写真調レンダリングには WebGL2 が必要です。この環境では「リアル表示」をお使いください", "warn", 8000);
  const bodies = renderBodies(app);
  if (!bodies.length) return void toast("表示中のモデルがありません", "info");
  let session: PhotorealSession;
  try {
    session = new PhotorealSession(app.vp, bodies);
  } catch (e) {
    for (const b of bodies) b.geometry.dispose();
    return void toast(`写真調レンダリングを開始できませんでした: ${(e as Error).message}`, "error", 8000);
  }
  // navigation still reaches the viewport: the render follows its camera
  session.canvas.style.pointerEvents = "none";
  const onView = () => {
    session.camera.copy(app.vp.camera);
    session.resize();
    session.restart();
  };
  app.vp.viewListeners.add(onView);
  const ro = new ResizeObserver(() => (session.resize(), session.restart()));
  ro.observe(app.vp.el);
  const panel = photorealPanel(app, session);
  current = { session, panel, off: () => (app.vp.viewListeners.delete(onView), ro.disconnect()) };
  setPhotorealState(true, () => exportImage(app).then(() => {}));
  session.start();
  app.ribbon.refresh();
}

export function closePhotoreal(app?: App) {
  const c = current;
  if (!c) return;
  current = null;
  setPhotorealState(false, null);
  c.off();
  for (const b of c.session.bodies) b.geometry.dispose();
  c.session.dispose();
  c.panel.remove();
  app?.ribbon.refresh();
}

/** Renders the image at the chosen resolution and downloads it. */
export async function exportImage(app: App): Promise<string | null> {
  const c = current;
  if (!c) return null;
  const r = RESOLUTIONS[resolution];
  const el = app.vp.el;
  const w = r.w || el.clientWidth * 2, hgt = r.h || el.clientHeight * 2;
  const out = c.panel.querySelector(".pr-progress");
  const url = await c.session.renderImage(w, hgt, c.session.targetSamples, (s) => out && (out.textContent = `書き出し中: ${s} / ${c.session.targetSamples} サンプル (${w} × ${hgt})`));
  download(`${app.env === "assembly" ? app.asm.doc.name : app.store.doc.name}-render.png`, await (await fetch(url)).blob(), "image/png");
  toast(`画像を保存しました (${w} × ${hgt})`, "ok");
  return url;
}

function photorealPanel(app: App, s: PhotorealSession): HTMLElement {
  const sel = <T extends string>(opts: Record<T, string> | [T, string][], value: T, f: (v: T) => void, attrs: Record<string, string> = {}) => {
    const e = h("select", attrs);
    for (const [k, label] of Array.isArray(opts) ? opts : (Object.entries(opts) as [T, string][])) e.append(h("option", { value: k }, label));
    e.value = value;
    e.addEventListener("change", () => f(e.value as T));
    return e;
  };
  const row = (label: string, ...c: Node[]) => h("div", { style: "display:flex;align-items:center;gap:6px;margin:4px 0" }, h("span", { style: "min-width:72px" }, label), ...c);
  const progress = h("div", { class: "pr-progress muted" }, "準備中…");
  s.onProgress = (n) => (progress.textContent = n >= s.targetSamples ? `完了: ${n} サンプル` : `描画中: ${n} / ${s.targetSamples} サンプル`);
  const denoise = h("input", { type: "checkbox" });
  denoise.checked = s.denoise;
  denoise.addEventListener("change", () => ((s.denoise = denoise.checked), s.restart()));
  const save = h("button", { class: "btn primary", "data-pr": "save" }, "画像を保存");
  save.addEventListener("click", () => {
    save.disabled = true;
    void exportImage(app).finally(() => (save.disabled = false));
  });
  const body = h(
    "div",
    { style: "padding:8px 10px;font-size:12px;overflow:auto" },
    row("背景・照明", sel(ENV_PRESETS, s.env, (v: EnvPreset) => (s.setEnvironment(v), s.restart()), { "data-pr": "env" })),
    row("サンプル数", sel<string>([["16", "16 (下書き)"], ["64", "64"], ["256", "256"], ["1024", "1024 (高品質)"]], String(s.targetSamples), (v) => ((s.targetSamples = Number(v)), s.start()), { "data-pr": "samples" })),
    row("ノイズ除去", h("label", {}, denoise, " 使う")),
    row("解像度", sel<string>(RESOLUTIONS.map((r, i) => [String(i), r.label]), String(resolution), (v) => (resolution = Number(v)), { "data-pr": "res" })),
    progress,
  );
  const mats = h("div", { class: "pr-materials" }, h("b", {}, "材質"));
  s.bodies.slice(0, 40).forEach((b, i) => mats.append(row(b.name.slice(0, 14), sel(MATERIAL_PRESETS, b.preset, (v: MaterialPreset) => (s.setPreset(i, v), s.restart())))));
  if (s.bodies.length > 40) mats.append(h("div", { class: "muted" }, `ほか ${s.bodies.length - 40} 個のボディは自動で割り当てました。`));
  body.append(mats, h("div", { style: "display:flex;gap:6px;margin-top:8px" }, save));
  return floatPanel(app, "photoreal-panel", "写真調レンダリング", "render", body, { width: 320, onClose: () => closePhotoreal(app) }).el;
}

/** Test / automation hooks (e2e). */
export const photorealApi = (app: App) => ({
  open: () => openPhotoreal(app),
  samples: () => current?.session.samples ?? -1,
  exportImage: () => exportImage(app),
  setSamples: (n: number) => current && (current.session.targetSamples = n),
  setResolution: (i: number) => (resolution = i),
  close: () => closePhotoreal(app),
  active: () => !!current,
});
