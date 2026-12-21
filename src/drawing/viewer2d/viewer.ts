// The 2D drawing viewer (PDF / DXF / the app's drawing sheets): pages, pan / zoom, fit, distance
// measurement with calibration, and the drawing comparison overlay.
import { h, toast } from "../../ui/dom";
import { dialog, panel, toolbar, type PanelHandle } from "../../ui/kit";
import { calibrate, distance, fitView, parseScale, realPerUnit, snapPoint, toPage, toScreen, zoomAt, type Doc2D, type Page2D, type Pt, type ViewXf } from "./model";
import { drawVector, rasterize } from "./raster";
import { diffRaster, type AnnoChange, type RasterDiff } from "../compare2d/diff";
import { formatNumber } from "../../core/expr";

export interface Measure {
  a: Pt;
  b: Pt;
  /** Real length (mm) with the current scale. */
  mm: number;
}

interface CompareState {
  other: Doc2D;
  diff: RasterDiff;
  overlay: HTMLCanvasElement;
  /** Page units per overlay px. */
  unitPerPx: number;
  annos: AnnoChange[];
  show: boolean;
  panel: PanelHandle | null;
}

const fmt = (v: number) => formatNumber(v, 2);

export class Drawing2DViewer {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private statusEl: HTMLElement;
  private pageLabel: HTMLElement;
  private measureBtn!: HTMLButtonElement;
  private doc: Doc2D | null = null;
  pageIndex = 0;
  page: Page2D | null = null;
  xf: ViewXf = { zoom: 1, pan: [0, 0] };
  /** The view shows the whole page (kept when the window is resized). */
  private fitted = true;
  /** Real / paper scale factor (1:2 drawing → 2); set by the scale field or a calibration. */
  scale = 1;
  measuring = false;
  private calibrating: ((a: Pt, b: Pt) => void) | null = null;
  private pick: Pt | null = null;
  private hover: Pt | null = null;
  measures: Measure[] = [];
  private cache: { pxPerUnit: number; img: HTMLCanvasElement; page: Page2D } | null = null;
  private pending: number | null = null;
  rendering = 0;
  private drag: { x: number; y: number; pan: Pt; moved: boolean } | null = null;
  compare: CompareState | null = null;
  private ro: ResizeObserver;

  constructor(host: HTMLElement, private onClose: () => void) {
    this.canvas = h("canvas", { class: "v2d-canvas", tabindex: "0", "aria-label": "2D 図面" });
    this.pageLabel = h("span", { class: "v2d-page" }, "");
    this.statusEl = h("div", { class: "v2d-status", role: "status" }, "");
    const bar = toolbar("2D 図面", [
      { label: "", icon: "chevronRight", class: "v2d-flip", title: "前のページ", data: { v2d: "prev" }, onClick: () => void this.setPage(this.pageIndex - 1) },
      this.pageLabel,
      { label: "", icon: "chevronRight", title: "次のページ", data: { v2d: "next" }, onClick: () => void this.setPage(this.pageIndex + 1) },
      { label: "全体表示", icon: "zoomFit", title: "全体表示 (F)", data: { v2d: "fit" }, onClick: () => this.fit() },
      { label: "+", title: "拡大", data: { v2d: "zoomin" }, onClick: () => this.zoomBy(1.25) },
      { label: "−", title: "縮小", data: { v2d: "zoomout" }, onClick: () => this.zoomBy(0.8) },
      { label: "測定", icon: "measure", title: "2 点間の距離を測ります (M)", data: { v2d: "measure" }, onClick: () => this.setMeasuring(!this.measuring) },
      { label: "尺度…", icon: "settings", title: "図面の尺度 (1:2 など) を設定します", data: { v2d: "scale" }, onClick: () => this.askScale() },
      { label: "校正", icon: "dimension", title: "既知の寸法の 2 点をクリックして尺度を合わせます", data: { v2d: "calibrate" }, onClick: () => this.startCalibrate() },
      { label: "閉じる", icon: "close", title: "2D 図面を閉じる (Esc)", data: { v2d: "close" }, onClick: () => this.close() },
    ], "v2d-bar");
    this.measureBtn = bar.querySelector('[data-v2d="measure"]')!;
    this.el = h("div", { class: "v2d", role: "region", "aria-label": "2D 図面ビューア" }, bar, h("div", { class: "v2d-area" }, this.canvas), this.statusEl);
    host.appendChild(this.el);
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.canvas.parentElement!);
    this.canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    this.canvas.addEventListener("pointerdown", (e) => this.onDown(e));
    this.canvas.addEventListener("pointermove", (e) => this.onMove(e));
    this.canvas.addEventListener("pointerup", (e) => this.onUp(e));
    this.canvas.addEventListener("keydown", (e) => this.onKey(e));
  }

  get name() {
    return this.doc?.name ?? "";
  }
  get document(): Doc2D | null {
    return this.doc;
  }

  async open(doc: Doc2D, page = 0) {
    this.doc?.dispose?.();
    this.doc = doc;
    this.measures = [];
    this.scale = 1;
    this.closeCompare();
    await this.setPage(page);
    this.canvas.focus();
  }

  async setPage(i: number) {
    if (!this.doc) return;
    i = Math.max(0, Math.min(this.doc.pageCount - 1, i));
    this.pageIndex = i;
    this.page = await this.doc.page(i);
    this.cache = null;
    this.pick = null;
    this.measures = [];
    this.pageLabel.textContent = `${i + 1} / ${this.doc.pageCount}`;
    this.fit();
    if (this.compare) await this.runCompare(this.compare.other, this.compare.annos);
  }

  close() {
    this.doc?.dispose?.();
    this.doc = null;
    this.closeCompare();
    this.ro.disconnect();
    this.el.remove();
    this.onClose();
  }

  // ------------------------------------------------------------- view ---

  private size(): [number, number] {
    const r = this.canvas.parentElement!.getBoundingClientRect();
    return [Math.max(1, r.width), Math.max(1, r.height)];
  }
  private resize() {
    const [w, hh] = this.size();
    if (this.fitted && this.page) this.xf = fitView(this.page, w, hh);
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(hh * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${hh}px`;
    this.draw();
  }

  fit() {
    if (!this.page) return;
    const [w, hh] = this.size();
    this.xf = fitView(this.page, w, hh);
    this.fitted = true;
    this.draw();
  }
  zoomBy(f: number, at?: Pt) {
    const [w, hh] = this.size();
    this.fitted = false;
    this.xf = zoomAt(this.xf, at ?? [w / 2, hh / 2], f);
    this.draw();
  }
  /** Zooms to a page rectangle. */
  zoomTo(x: number, y: number, w: number, hh: number) {
    const [cw, ch] = this.size();
    this.fitted = false;
    this.xf = fitView({ width: w, height: hh }, cw, ch, 40);
    this.xf.pan = [this.xf.pan[0] - x * this.xf.zoom, this.xf.pan[1] - y * this.xf.zoom];
    this.draw();
  }

  /** Raster content at the current zoom (re-rendered when the zoom changes a lot). */
  private ensureRaster() {
    const p = this.page;
    if (!p?.render) return;
    const want = this.xf.zoom * (window.devicePixelRatio || 1);
    const c = this.cache;
    if (c && c.page === p && want / c.pxPerUnit < 1.4 && want / c.pxPerUnit > 0.6) return;
    if (this.pending !== null) clearTimeout(this.pending);
    this.pending = window.setTimeout(() => {
      this.pending = null;
      this.rendering++;
      void p
        .render!(want)
        .then((img) => {
          if (this.page === p) this.cache = { pxPerUnit: want, img, page: p };
          this.draw();
        })
        .catch((e: Error) => toast(`ページを描画できませんでした: ${e.message}`, "error"))
        .finally(() => this.rendering--);
    }, c ? 120 : 0);
  }

  draw() {
    const ctx = this.canvas.getContext("2d");
    const p = this.page;
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (!p) return;
    const { zoom, pan } = this.xf;
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * pan[0], dpr * pan[1]);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, p.width, p.height);
    if (this.compare?.show) {
      ctx.imageSmoothingEnabled = false;
      const c = this.compare;
      ctx.drawImage(c.overlay, 0, 0, c.overlay.width * c.unitPerPx, c.overlay.height * c.unitPerPx);
      ctx.imageSmoothingEnabled = true;
    } else if (p.render) {
      this.ensureRaster();
      if (this.cache?.page === p) ctx.drawImage(this.cache.img, 0, 0, p.width, p.height);
    } else drawVector(ctx, p, zoom * dpr);
    ctx.strokeStyle = "#94a3b8";
    ctx.lineWidth = 1 / zoom;
    ctx.strokeRect(0, 0, p.width, p.height);
    // measurements (screen space)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const line = (a: Pt, b: Pt, label: string, color: string) => {
      const A = toScreen(this.xf, a), B = toScreen(this.xf, b);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(...A);
      ctx.lineTo(...B);
      ctx.stroke();
      for (const q of [A, B]) ctx.fillRect(q[0] - 3, q[1] - 3, 6, 6);
      ctx.font = "13px sans-serif";
      const m: Pt = [(A[0] + B[0]) / 2 + 6, (A[1] + B[1]) / 2 - 6];
      const w = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fillRect(m[0] - 2, m[1] - 13, w + 4, 17);
      ctx.fillStyle = color;
      ctx.fillText(label, m[0], m[1]);
    };
    for (const m of this.measures) line(m.a, m.b, `${fmt(m.mm)} mm`, "#2563eb");
    if (this.pick && this.hover) line(this.pick, this.hover, `${fmt(this.realLength(this.pick, this.hover))} mm`, this.calibrating ? "#d97706" : "#2563eb");
    else if (this.hover && (this.measuring || this.calibrating)) {
      const s = toScreen(this.xf, this.hover);
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 1;
      ctx.strokeRect(s[0] - 4, s[1] - 4, 8, 8);
    }
    this.updateStatus();
  }

  private updateStatus() {
    if (!this.doc) return;
    const pct = Math.round(this.xf.zoom * (1 / ((this.doc.mmPerUnit * 96) / 25.4)) * 100);
    const parts = [`${this.doc.name}`, `表示 ${pct}%`, `尺度 ${this.scaleText()}`];
    const last = this.measures.at(-1);
    if (last) parts.push(`距離 ${fmt(last.mm)} mm`);
    if (this.calibrating) parts.push("校正: 既知の寸法の 2 点をクリック");
    else if (this.measuring) parts.push(this.pick ? "2 点目をクリック" : "1 点目をクリック");
    if (this.compare) parts.push(`比較: 追加 ${this.compare.diff.added} px / 削除 ${this.compare.diff.removed} px`);
    this.statusEl.textContent = parts.join("　");
  }

  scaleText(): string {
    const s = this.scale;
    return s >= 1 ? `1:${fmt(s)}` : `${fmt(1 / s)}:1`;
  }

  realLength(a: Pt, b: Pt): number {
    return distance(a, b) * realPerUnit(this.doc?.mmPerUnit ?? 1, this.scale);
  }

  // ----------------------------------------------------------- measure ---

  setMeasuring(on: boolean) {
    this.measuring = on;
    this.calibrating = null;
    this.pick = null;
    this.measureBtn.classList.toggle("active", on);
    this.measureBtn.setAttribute("aria-pressed", String(on));
    this.canvas.style.cursor = on ? "crosshair" : "";
    this.draw();
  }

  /** Measures between two page points (also used by the click handler). */
  addMeasure(a: Pt, b: Pt): Measure {
    const m = { a, b, mm: this.realLength(a, b) };
    this.measures.push(m);
    this.draw();
    return m;
  }

  private askScale() {
    const input = h("input", { type: "text", value: this.scaleText(), "aria-label": "尺度" });
    dialog({
      title: "図面の尺度",
      body: h("div", { class: "v2d-form" }, h("label", {}, "尺度 (1:2 = 実物は紙の 2 倍)", input)),
      buttons: [
        { label: "キャンセル" },
        {
          label: "OK",
          primary: true,
          onClick: () => {
            const s = parseScale(input.value);
            if (!s) return void toast("尺度は 1:2 のように入力してください", "warn"), false;
            this.setScale(s);
            return true;
          },
        },
      ],
    });
  }

  setScale(s: number) {
    this.scale = s;
    for (const m of this.measures) m.mm = this.realLength(m.a, m.b);
    this.draw();
  }

  /** Calibration: pick two points of a known dimension, then enter its value. */
  startCalibrate(known?: number): Promise<number | null> {
    this.setMeasuring(false);
    this.canvas.style.cursor = "crosshair";
    return new Promise((res) => {
      this.calibrating = (a, b) => {
        this.calibrating = null;
        this.pick = null;
        this.canvas.style.cursor = "";
        const apply = (v: number) => {
          try {
            this.setScale(calibrate(a, b, v, this.doc?.mmPerUnit ?? 1));
            toast(`尺度を ${this.scaleText()} に合わせました`, "ok");
            res(this.scale);
          } catch (e) {
            toast((e as Error).message, "warn");
            res(null);
          }
        };
        if (known !== undefined) return apply(known);
        const input = h("input", { type: "number", step: "any", min: "0", value: fmt(this.realLength(a, b)), "aria-label": "既知の寸法 (mm)" });
        dialog({
          title: "校正",
          body: h("div", { class: "v2d-form" }, h("label", {}, "2 点間の実際の寸法 (mm)", input)),
          buttons: [
            { label: "キャンセル", onClick: () => void res(null) },
            { label: "OK", primary: true, onClick: () => apply(parseFloat(input.value)) },
          ],
        });
      };
      this.draw();
    });
  }

  // ------------------------------------------------------------ events ---

  private local(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  private pagePoint(e: { clientX: number; clientY: number }): Pt {
    return snapPoint(this.xf, this.page?.snaps, toPage(this.xf, this.local(e)));
  }

  private onWheel(e: WheelEvent) {
    e.preventDefault();
    this.zoomBy(Math.exp(-e.deltaY * 0.0015), this.local(e));
  }
  private onDown(e: PointerEvent) {
    this.canvas.focus();
    this.canvas.setPointerCapture(e.pointerId);
    this.drag = { x: e.clientX, y: e.clientY, pan: [...this.xf.pan], moved: false };
  }
  private onMove(e: PointerEvent) {
    if (this.drag) {
      const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
      if (this.drag.moved) {
        this.xf = { zoom: this.xf.zoom, pan: [this.drag.pan[0] + dx, this.drag.pan[1] + dy] };
        this.fitted = false;
        this.draw();
        return;
      }
    }
    if (this.measuring || this.calibrating) {
      this.hover = this.pagePoint(e);
      this.draw();
    }
  }
  private onUp(e: PointerEvent) {
    const d = this.drag;
    this.drag = null;
    if (!d || d.moved || e.button !== 0) return;
    if (!this.measuring && !this.calibrating) return;
    const p = this.pagePoint(e);
    if (!this.pick) {
      this.pick = p;
      this.hover = p;
      this.draw();
      return;
    }
    const a = this.pick;
    this.pick = null;
    if (this.calibrating) this.calibrating(a, p);
    else {
      const m = this.addMeasure(a, p);
      this.statusEl.dataset.last = String(m.mm);
    }
  }
  private onKey(e: KeyboardEvent) {
    if (e.key === "f" || e.key === "F") this.fit();
    else if (e.key === "m" || e.key === "M") this.setMeasuring(!this.measuring);
    else if (e.key === "PageDown") void this.setPage(this.pageIndex + 1);
    else if (e.key === "PageUp") void this.setPage(this.pageIndex - 1);
    else if (e.key === "Escape") {
      if (this.pick || this.measuring || this.calibrating) this.setMeasuring(false);
      else this.close();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  // ----------------------------------------------------------- compare ---

  /**
   * Compares the open page (A, reference) with the same page of `other` (B): both rasterised at
   * the same paper scale; removed ink red, added ink green. `annos`: annotation changes to list.
   */
  async runCompare(other: Doc2D, annos: AnnoChange[] = []): Promise<RasterDiff | null> {
    const pa = this.page, doc = this.doc;
    if (!pa || !doc) return null;
    const pb = await other.page(Math.min(this.pageIndex, other.pageCount - 1));
    // ~1600 px on the long side of A; B at the same paper mm per px
    const px = 1600 / Math.max(pa.width, pa.height);
    const pxB = px * (other.mmPerUnit / doc.mmPerUnit);
    const [ia, ib] = await Promise.all([rasterize(pa, px), rasterize(pb, pxB)]);
    const w = Math.max(ia.width, ib.width), hh = Math.max(ia.height, ib.height);
    const read = (img: HTMLCanvasElement) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = hh;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, w, hh);
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, w, hh).data;
    };
    const diff = diffRaster(read(ia), read(ib), w, hh, { tolPx: 2 });
    const overlay = document.createElement("canvas");
    overlay.width = w;
    overlay.height = hh;
    overlay.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(diff.rgba), w, hh), 0, 0);
    this.compare?.panel?.close();
    this.compare = { other, diff, overlay, unitPerPx: 1 / px, annos, show: true, panel: null };
    this.compare.panel = this.comparePanel();
    this.draw();
    return diff;
  }

  closeCompare() {
    const c = this.compare;
    this.compare = null;
    c?.panel?.close();
    this.draw();
  }

  private comparePanel(): PanelHandle {
    const c = this.compare!;
    const d = c.diff;
    const toggle = h("button", { class: "btn", "data-v2d": "overlay" }, "差分表示の切り替え");
    toggle.addEventListener("click", () => ((c.show = !c.show), this.draw()));
    const regions = h(
      "ol",
      { class: "v2d-list" },
      ...d.regions.slice(0, 30).map(([x, y, w, hh], i) => {
        const li = h("li", {}, h("button", { class: "link" }, `変更箇所 ${i + 1}`));
        li.addEventListener("click", () => this.zoomTo(x * c.unitPerPx, y * c.unitPerPx, w * c.unitPerPx, hh * c.unitPerPx));
        return li;
      }),
    );
    const annoRows = c.annos.map((a) => {
      const what = a.change === "added" ? "追加" : a.change === "removed" ? "削除" : "変更";
      const val = a.valueBefore !== undefined && a.valueAfter !== undefined && a.valueBefore !== a.valueAfter ? `${fmt(a.valueBefore)} → ${fmt(a.valueAfter)}` : a.change === "changed" ? `${a.before ?? ""} → ${a.after ?? ""}` : (a.after ?? a.before ?? "");
      return h("tr", { class: `v2d-${a.change}`, "data-anno": a.id }, h("td", {}, a.sheet), h("td", {}, a.label), h("td", {}, what), h("td", {}, val));
    });
    const body = h(
      "div",
      { class: "v2d-cmp" },
      h("p", {}, `A: ${this.doc?.name ?? ""} ／ B: ${c.other.name}`),
      h("p", { class: "v2d-legend" }, h("span", { class: "v2d-sw removed" }), `削除 (A のみ) ${d.removed} px　`, h("span", { class: "v2d-sw added" }), `追加 (B のみ) ${d.added} px`),
      toggle,
      d.regions.length ? h("div", {}, h("h4", {}, `形状の変更 ${d.regions.length} 箇所`), regions) : h("p", {}, "形状の違いはありません"),
      c.annos.length ? h("div", {}, h("h4", {}, `注記・寸法の変更 ${c.annos.length} 件`), h("table", { class: "v2d-table" }, h("thead", {}, h("tr", {}, h("th", {}, "シート"), h("th", {}, "種類"), h("th", {}, "変更"), h("th", {}, "内容"))), h("tbody", {}, ...annoRows))) : null,
    );
    return panel({ id: "v2d-compare", title: "図面の比較", icon: "compare", body, host: this.el, width: 360, onClose: () => ((c.show = false), this.draw()) });
  }
}
