// 組立手順アニメーション: panel to build the step list (components moving in
// along a direction, camera key frames / orbit), play it, and export a work
// instruction document and a video (GIF / MP4 / WebM).
import * as THREE from "three";
import type { App } from "../../app";
import { download, h, toast } from "../../ui/dom";
import { floatPanel } from "../../ui/bomPanel";
import { numberField, selectField, textField, toolbar, type PanelHandle } from "../../ui/kit";
import type { AssemblyEnv } from "../env";
import { explodeOffsets } from "../motion";
import { workInstructionHtml } from "./doc";
import { encodeGif, type GifFrame } from "./gif";
import { cameraAt, frameTimes, offsetsAt, stepAt, totalDuration, type AsmStep, type CameraKey, type V3 } from "./model";
import { encodeVideo, type VideoFormat } from "./video";

const DIRS: { value: string; label: string; v: V3 | null }[] = [
  { value: "auto", label: "自動 (分解方向)", v: null },
  { value: "+x", label: "+X", v: [1, 0, 0] },
  { value: "-x", label: "−X", v: [-1, 0, 0] },
  { value: "+y", label: "+Y", v: [0, 1, 0] },
  { value: "-y", label: "−Y", v: [0, -1, 0] },
  { value: "+z", label: "+Z (上から)", v: [0, 0, 1] },
  { value: "-z", label: "−Z", v: [0, 0, -1] },
];

let seq = 0;
const sid = () => `st${Date.now().toString(36)}${++seq}`;

export class StepsController {
  private panel: PanelHandle | null = null;
  private list = h("div", { class: "steps-list" });
  private status = h("div", { class: "steps-status muted", "data-k": "steps-status" });
  private slider = h("input", { type: "range", min: "0", max: "1", step: "0.01", value: "1", class: "steps-time", "data-k": "steps-time" });
  private playing = false;
  /** camera before the first step (captured when the panel opens) */
  private start: CameraKey | null = null;
  busy = false;
  constructor(private app: App) {}
  private get env(): AssemblyEnv {
    return this.app.asm;
  }
  get steps(): AsmStep[] {
    return this.env.doc.steps ?? [];
  }
  private save(steps: AsmStep[], label = "組立手順") {
    this.env.store.mutate(label, (d) => (d.steps = steps.map((s) => ({ ...s, comps: [...s.comps] }))));
    this.renderList();
  }
  private camNow(): CameraKey {
    const v = this.app.vp.view;
    return { target: [v.target.x, v.target.y, v.target.z], quat: [v.quat.x, v.quat.y, v.quat.z, v.quat.w], height: v.height };
  }
  private setCam(c: CameraKey) {
    const vp = this.app.vp;
    vp.anim = null;
    vp.view = { target: new THREE.Vector3(...c.target), quat: new THREE.Quaternion(...c.quat), height: c.height };
    vp.updateCamera();
  }
  /** Auto direction / distance for a group from the explode offsets. */
  private autoDir(comps: string[]): { dir: V3; dist: number } {
    const env = this.env;
    const all = env.doc.components.map((c) => ({ id: c.id, matrix: c.matrix, grounded: c.grounded, ...env.compBox(c) }));
    const ex = explodeOffsets(all, env.solverConstraints(), 1);
    const s = new THREE.Vector3();
    for (const id of comps) s.add(new THREE.Vector3(...(ex.get(id) ?? [0, 0, 0])));
    const span = Math.max(...all.map((c) => c.size), 10);
    if (s.lengthSq() < 1e-9) s.set(0, 0, 1);
    s.normalize();
    return { dir: [s.x, s.y, s.z], dist: Math.round(span * 0.8) };
  }
  addStep(comps: string[], name?: string) {
    if (!comps.length) return toast("ステップに入れるコンポーネントを選択してください", "warn");
    const { dir, dist } = this.autoDir(comps);
    const nm = (id: string) => this.env.doc.components.find((c) => c.id === id)?.name ?? id;
    this.save([...this.steps, { id: sid(), name: name ?? `${comps.map(nm).join("・")} を取り付ける`, note: "", comps, dir, dist, duration: 1.5, camera: null, orbit: 0 }], "組立手順の追加");
  }
  /** One step per movable component, in browser order. */
  autoCreate() {
    const comps = this.env.doc.components.filter((c) => !c.grounded && c.visible !== false);
    if (!comps.length) return toast("動かせるコンポーネントがありません", "warn");
    const steps: AsmStep[] = comps.map((c) => ({ id: sid(), name: `${c.name} を取り付ける`, note: "", comps: [c.id], ...this.autoDir([c.id]), duration: 1.5, camera: null, orbit: 0 }));
    this.save(steps, "組立手順の自動作成");
  }
  /** Show the animation at time t (s). */
  showAt(t: number) {
    const steps = this.steps;
    if (!steps.length) return;
    this.env.stepOffsets = offsetsAt(steps, t) as Map<string, [number, number, number]>;
    this.env.render();
    if (this.start) this.setCam(cameraAt(steps, t, this.start));
    const { index } = stepAt(steps, t);
    this.status.textContent = `手順 ${index + 1}/${steps.length}: ${steps[index].name}  (${t.toFixed(2)} / ${totalDuration(steps).toFixed(2)} s)`;
    this.slider.value = String(t / (totalDuration(steps) || 1));
  }
  private clearView() {
    this.env.stepOffsets = null;
    this.env.render();
  }
  async play() {
    if (this.playing) return void (this.playing = false);
    const T = totalDuration(this.steps);
    if (!T) return toast("手順がありません", "warn");
    this.playing = true;
    const t0 = performance.now();
    while (this.playing) {
      const t = (performance.now() - t0) / 1000;
      this.showAt(Math.min(t, T));
      if (t >= T) break;
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    }
    this.playing = false;
  }
  /** Render the viewport at time t and copy it into `canvas` (scaled). */
  private frameInto(t: number, canvas: HTMLCanvasElement) {
    this.showAt(t);
    const vp = this.app.vp;
    vp.needsRender = true;
    vp.tick(performance.now());
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(vp.renderer.domElement, 0, 0, canvas.width, canvas.height);
    const { index } = stepAt(this.steps, t);
    ctx.font = `${Math.max(12, Math.round(canvas.height / 26))}px sans-serif`;
    ctx.fillStyle = "rgba(0,0,0,.65)";
    ctx.fillText(`${index + 1}. ${this.steps[index].name}`, 10, canvas.height - 12);
  }
  private size(maxW: number) {
    const src = this.app.vp.renderer.domElement;
    const w = Math.min(maxW, src.width) & ~1;
    return { w, h: Math.round((w * src.height) / src.width) & ~1 };
  }
  async exportVideo(fmt: "gif" | VideoFormat, opts: { fps?: number; width?: number; download?: boolean } = {}): Promise<Blob | null> {
    const steps = this.steps;
    if (!steps.length) {
      toast("手順がありません", "warn");
      return null;
    }
    this.busy = true;
    const fps = opts.fps ?? (fmt === "gif" ? 10 : 24);
    const { w, h: ht } = this.size(opts.width ?? (fmt === "gif" ? 480 : 960));
    const times = frameTimes(steps, fps);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = ht;
    try {
      let blob: Blob;
      if (fmt === "gif") {
        const frames: GifFrame[] = [];
        for (let i = 0; i < times.length; i++) {
          this.frameInto(times[i], canvas);
          frames.push({ data: canvas.getContext("2d")!.getImageData(0, 0, w, ht).data });
          this.status.textContent = `GIF: ${i + 1}/${times.length}`;
          if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
        }
        blob = new Blob([encodeGif(w, ht, frames, Math.round(100 / fps))], { type: "image/gif" });
      } else {
        blob = await encodeVideo(fmt, {
          width: w,
          height: ht,
          fps,
          count: times.length,
          draw: async (i, c) => {
            this.frameInto(times[i], c);
            if (i % 4 === 0) await new Promise((r) => setTimeout(r, 0));
          },
          progress: (i) => (this.status.textContent = `${fmt.toUpperCase()}: ${i + 1}/${times.length}`),
        });
      }
      this.lastExport = { fmt, size: blob.size, type: blob.type, frames: times.length, head: Array.from(new Uint8Array(await blob.slice(0, 16).arrayBuffer())) };
      if (opts.download !== false) download(`${this.env.doc.name}_組立手順.${fmt}`, blob, blob.type);
      this.status.textContent = `${fmt.toUpperCase()} を書き出しました (${(blob.size / 1024).toFixed(0)} KB, ${times.length} フレーム)`;
      return blob;
    } catch (e) {
      toast((e as Error).message, "error");
      return null;
    } finally {
      this.busy = false;
    }
  }
  /** For tests: the last exported file. */
  lastExport: { fmt: string; size: number; type: string; frames: number; head: number[] } | null = null;
  /** Work instructions: one image per step (at its end) + notes. */
  workInstructions(doDownload = true): string {
    const steps = this.steps;
    const canvas = document.createElement("canvas");
    const { w, h: ht } = this.size(640);
    canvas.width = w;
    canvas.height = ht;
    let t = 0;
    const imgs = steps.map((s) => {
      t += s.duration;
      this.frameInto(t - 1e-6, canvas);
      return canvas.toDataURL("image/png");
    });
    const html = workInstructionHtml(this.env.doc.name, steps, imgs, (id) => this.env.doc.components.find((c) => c.id === id)?.name ?? id);
    if (doDownload) download(`${this.env.doc.name}_作業手順書.html`, html, "text/html");
    return html;
  }
  printPdf() {
    const html = this.workInstructions(false);
    const w = window.open("", "_blank");
    if (!w) return toast("ポップアップが開けません。HTML を書き出して印刷してください", "warn");
    w.document.write(html);
    w.document.close();
    setTimeout(() => w.print(), 300);
  }
  private renderList() {
    const steps = this.steps;
    this.list.innerHTML = "";
    const nm = (id: string) => this.env.doc.components.find((c) => c.id === id)?.name ?? id;
    steps.forEach((s, i) => {
      const upd = (f: (x: AsmStep) => void) => {
        const next = this.steps.map((x) => ({ ...x }));
        f(next[i]);
        this.save(next, "組立手順の変更");
      };
      const dirKey = DIRS.find((d) => d.v && d.v.every((v, k) => Math.abs(v - s.dir[k]) < 1e-6))?.value ?? "auto";
      const body = h(
        "div",
        { class: "steps-item", "data-k": "steps-item" },
        h("div", { class: "steps-head" }, h("b", {}, `${i + 1}.`), h("span", { class: "muted" }, ` ${s.comps.map(nm).join("、")}`)),
        textField({ label: "名前", value: s.name, onChange: (v) => upd((x) => (x.name = v)) }).el,
        textField({ label: "注記", value: s.note, placeholder: "作業の注意・工具・トルクなど", onChange: (v) => upd((x) => (x.note = v)) }).el,
        selectField({ label: "入る方向", options: DIRS.map((d) => ({ value: d.value, label: d.label })), value: dirKey, onChange: (v) => upd((x) => (x.dir = DIRS.find((d) => d.value === v)?.v ?? this.autoDir(x.comps).dir)) }).el,
        numberField({ label: "距離", value: s.dist, unit: "mm", min: 0, onChange: (v) => upd((x) => (x.dist = v)) }).el,
        numberField({ label: "時間", value: s.duration, unit: "s", min: 0.1, onChange: (v) => upd((x) => (x.duration = v)) }).el,
        numberField({ label: "回り込み", value: s.orbit, unit: "deg", onChange: (v) => upd((x) => (x.orbit = v)) }).el,
        toolbar("手順の操作", [
          { label: s.camera ? "カメラを更新" : "カメラを記録", icon: "screenshot", title: "現在のカメラをこの手順の終わりの視点にします", onClick: () => upd((x) => (x.camera = this.camNow())) },
          { label: "表示", title: "この手順の終わりを表示", onClick: () => this.showAt(steps.slice(0, i + 1).reduce((a, x) => a + x.duration, 0) - 1e-6) },
          { label: "↑", title: "前へ", onClick: () => i > 0 && this.save(this.steps.map((x, k, a) => (k === i - 1 ? a[i] : k === i ? a[i - 1] : x)), "組立手順の並べ替え") },
          { label: "削除", title: "手順を削除", onClick: () => this.save(this.steps.filter((_, k) => k !== i), "組立手順の削除") },
        ]),
      );
      this.list.appendChild(body);
    });
    if (!steps.length) this.list.appendChild(h("p", { class: "muted" }, "手順がありません。部品を選んで「選択から追加」するか「自動作成」を押してください。"));
  }
  open() {
    if (this.panel) return;
    this.app.cancelAsmCommand();
    this.start = this.camNow();
    this.slider.addEventListener("input", () => this.showAt(Number(this.slider.value) * totalDuration(this.steps)));
    const body = h(
      "div",
      { class: "steps-panel" },
      toolbar("手順の作成", [
        { label: "選択から追加", icon: "new", data: { k: "steps-add" }, onClick: () => this.addStep([...this.env.selected].filter((id) => this.env.doc.components.some((c) => c.id === id))) },
        { label: "自動作成", data: { k: "steps-auto" }, title: "動かせる部品ごとに 1 手順ずつ作成します", onClick: () => this.autoCreate() },
      ]),
      this.list,
      toolbar("再生", [
        { label: "再生 / 停止", icon: "play", data: { k: "steps-play" }, onClick: () => void this.play() },
        { label: "組立状態", title: "アニメーションを解除して組立状態を表示", onClick: () => this.clearView() },
      ]),
      this.slider,
      this.status,
      toolbar("書き出し", [
        { label: "作業手順書 (HTML)", data: { k: "steps-doc" }, onClick: () => void this.workInstructions() },
        { label: "PDF (印刷)", onClick: () => this.printPdf() },
        { label: "GIF", data: { k: "steps-gif" }, onClick: () => void this.exportVideo("gif") },
        { label: "MP4", data: { k: "steps-mp4" }, onClick: () => void this.exportVideo("mp4") },
        { label: "WebM", data: { k: "steps-webm" }, onClick: () => void this.exportVideo("webm") },
      ]),
    );
    this.renderList();
    this.panel = floatPanel(this.app, "steps-panel", "組立手順", "explode", body, {
      width: 380,
      onClose: () => {
        this.playing = false;
        this.panel = null;
        this.clearView();
      },
    });
  }
  close() {
    this.panel?.close();
  }
}

const controllers = new WeakMap<App, StepsController>();
export function stepsController(app: App): StepsController {
  let c = controllers.get(app);
  if (!c) controllers.set(app, (c = new StepsController(app)));
  return c;
}
