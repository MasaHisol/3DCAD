// HTML viewer: the page (toolbar, side panel with model tree / saved views / markup / drawings /
// information, viewport), the stage-2 right-click visibility operations, section plane and
// measurement. `window.hv` exposes a small test hook (scripts/e2e-htmlviewer.mjs).
import { Plane, Vector3 } from "three";
import type { BodyMesh } from "../kernel/protocol";
import { STATUS_COLORS } from "../markup/svg";
import { KIND_LABELS, STATUS_LABELS } from "../markup/types";
import { AnnoLayer, MarkupOverlay, placeMeasureLabels } from "./anno";
import { MeasureTool } from "./measure";
import { viewerFeatures, type HvDoc, type HvItem, type HvView } from "./payload";
import { HvScene } from "./scene";
import { openSheet } from "./sheet";

type El = HTMLElement;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...kids);
  return e;
}
const btn = (label: string, title: string, fn: () => void, attrs: Record<string, string> = {}) => {
  const b = el("button", { title, ...attrs }, label);
  b.addEventListener("click", fn);
  return b;
};

interface MenuEntry {
  label: string;
  act?: string;
  fn?: () => void;
  disabled?: boolean;
}

export class Viewer {
  readonly s: HvScene;
  readonly feats: ReturnType<typeof viewerFeatures>;
  readonly measure: MeasureTool | null;
  readonly pmi: AnnoLayer | null = null;
  readonly notes: AnnoLayer | null = null;
  readonly markup: MarkupOverlay | null = null;
  private readonly root: El;
  private readonly side: El;
  private readonly pane: El;
  private readonly vp: El;
  private readonly status: El;
  private readonly measLabels: El;
  private tab = "tree";
  private menuEl: El | null = null;
  private sectionUi: El | null = null;
  private sectionAxis = 2;
  private sectionPos = 0.5;
  private sectionFlip = false;

  constructor(readonly doc: HvDoc, meshes: BodyMesh[]) {
    this.feats = viewerFeatures(doc);
    this.root = el("div", { id: "hv" });
    const top = el("div", { class: "hv-top" });
    this.side = el("div", { class: "hv-side" });
    this.vp = el("div", { class: "hv-vp" });
    this.root.append(top, this.side, this.vp);
    document.body.appendChild(this.root);
    this.s = new HvScene(this.vp, doc, meshes);
    const labels = el("div", { class: "hv-labels" });
    this.measLabels = el("div", { class: "hv-labels" });
    this.status = el("div", { class: "hv-status" });
    this.vp.append(labels, this.measLabels, this.status);
    if (doc.pmi) this.pmi = new AnnoLayer(this.s, labels, doc.pmi, "pmi");
    if (doc.measureNotes) this.notes = new AnnoLayer(this.s, labels, doc.measureNotes, "note");
    if (doc.markup) this.markup = new MarkupOverlay(this.s, this.vp, doc.markup);
    this.measure = this.feats.measure ? new MeasureTool(this.s) : null;
    this.s.listeners.add(() => {
      this.pmi?.place();
      this.notes?.place();
      this.markup?.draw();
      if (this.measure) placeMeasureLabels(this.s, this.measLabels, this.measure);
    });
    this.buildTop(top);
    const tabs = el("div", { class: "hv-tabs" });
    this.pane = el("div", { class: "hv-pane" });
    this.side.append(tabs, this.pane);
    const tabDefs: [string, string, boolean][] = [["tree", "モデル", true], ["views", "ビュー", this.feats.views], ["markup", "マークアップ", this.feats.markup], ["drawings", "図面", this.feats.drawings], ["info", "情報", true]];
    for (const [id, label, on] of tabDefs) if (on) tabs.appendChild(btn(label, label, () => this.showTab(id), { "data-tab": id }));
    this.showTab("tree");
    this.bindViewport();
    document.addEventListener("keydown", (e) => this.key(e));
    document.addEventListener("pointerdown", (e) => {
      if (this.menuEl && !this.menuEl.contains(e.target as Node)) this.closeMenu();
    });
    this.s.applyState();
  }

  // ------------------------------------------------------------ toolbar ---

  private buildTop(top: El) {
    top.append(el("span", { class: "hv-title", title: this.doc.title }, this.doc.title));
    top.append(btn("☰", "パネルの表示/非表示", () => this.root.classList.toggle(window.innerWidth <= 700 ? "panel" : "nopanel")));
    top.append(btn("ホーム", "最初の視点に戻す", () => this.s.setCamera(this.doc.home, true), { "data-hv": "home" }));
    top.append(btn("全体表示", "全体を表示 (F)", () => this.s.fit(), { "data-hv": "fit" }));
    top.append(el("span", { class: "hv-sep" }));
    for (const [k, l] of [["front", "正面"], ["top", "上面"], ["right", "右側面"], ["iso", "等角"]]) top.append(btn(l, `${l}から見る`, () => this.s.stdView(k), { "data-hv": `std-${k}` }));
    top.append(el("span", { class: "hv-sep" }));
    top.append(btn("断面", "断面 (切断面を 1 枚表示)", () => this.toggleSection(), { "data-hv": "section" }));
    if (this.measure) top.append(btn("測定", "2 点間の距離を測定 (M)。頂点・エッジにスナップします", () => this.toggleMeasure(), { "data-hv": "measure" }));
    const toggle = (label: string, key: string, layer: { visible: boolean; setVisible?: (b: boolean) => void } | null, after?: () => void) => {
      if (!layer) return;
      const b = btn(label, `${label}の表示/非表示`, () => {
        if (layer.setVisible) layer.setVisible(!layer.visible);
        else layer.visible = !layer.visible;
        b.classList.toggle("on", layer.visible);
        after?.();
        this.s.invalidate();
      }, { "data-hv": key, class: "on" });
      top.append(b);
    };
    toggle("PMI", "pmi", this.pmi);
    toggle("測定注記", "notes", this.notes);
    toggle("マークアップ", "markup", this.markup, () => this.markup?.draw());
  }

  private setActive(key: string, on: boolean) {
    this.root.querySelector(`[data-hv="${key}"]`)?.classList.toggle("on", on);
  }

  toggleMeasure(on = !this.measure?.active) {
    if (!this.measure) return;
    this.measure.active = on;
    this.measure.first = null;
    this.measure.hover(-1e6, -1e6);
    this.setActive("measure", on);
    this.say(on ? "測定: 1 点目をクリックしてください (Esc で終了)" : "");
  }

  private say(t: string) {
    this.status.textContent = t;
  }

  // ------------------------------------------------------------ section ---

  toggleSection(on = !this.s.section) {
    if (!on) {
      this.s.section = null;
      this.sectionUi?.remove();
      this.sectionUi = null;
    } else {
      this.updateSection();
      if (!this.sectionUi) {
        const axis = el("select", { "aria-label": "切断方向" });
        ["X", "Y", "Z"].forEach((a, i) => axis.append(el("option", { value: String(i), ...(i === this.sectionAxis ? { selected: "" } : {}) }, `${a} 方向`)));
        axis.addEventListener("change", () => ((this.sectionAxis = Number(axis.value)), this.updateSection()));
        const pos = el("input", { type: "range", min: "0", max: "1", step: "0.005", value: String(this.sectionPos), "aria-label": "位置" });
        pos.addEventListener("input", () => ((this.sectionPos = Number(pos.value)), this.updateSection()));
        const flip = btn("反転", "残す側を反転", () => ((this.sectionFlip = !this.sectionFlip), this.updateSection()));
        this.sectionUi = el("div", { class: "hv-section" }, axis, pos, flip);
        this.vp.appendChild(this.sectionUi);
      }
    }
    this.setActive("section", !!this.s.section);
    this.s.applyState();
  }

  private updateSection() {
    const b = this.s.box;
    const n = new Vector3().setComponent(this.sectionAxis, this.sectionFlip ? 1 : -1);
    const lo = b.min.getComponent(this.sectionAxis), hi = b.max.getComponent(this.sectionAxis);
    const at = lo + (hi - lo) * this.sectionPos;
    this.s.section = new Plane(n, this.sectionFlip ? -at : at);
    this.s.applyState();
  }

  // ------------------------------------------------------------ viewport ---

  private bindViewport() {
    this.s.onHover = (e) => {
      if (this.measure?.active) {
        const sn = this.measure.hover(e.clientX, e.clientY);
        this.say(sn ? `${this.measure.first ? "2 点目" : "1 点目"}: ${{ vertex: "頂点", edge: "エッジ", face: "面" }[sn.kind]}` : "測定: モデル上をクリックしてください");
      }
    };
    this.s.onClick = (e) => {
      if (this.measure?.active) {
        const r = this.measure.click(e.clientX, e.clientY);
        if (r) this.say(`距離 ${r.dist.toFixed(2)} mm`);
        return;
      }
      const hit = this.s.pick(e.clientX, e.clientY);
      const id = hit ? this.s.objs[hit.body].item : null;
      this.select(id ? (e.ctrlKey || e.shiftKey ? this.toggleSel(id) : [id]) : []);
    };
    this.s.onContext = (e) => {
      const hit = this.s.pick(e.clientX, e.clientY);
      const id = hit ? this.s.objs[hit.body].item : null;
      if (id && !this.s.selected.has(id)) this.select([id]);
      this.openMenu(e.clientX, e.clientY, id ? [...this.s.selected] : []);
    };
  }

  private toggleSel(id: string): string[] {
    const s = new Set(this.s.selected);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    return [...s];
  }

  select(ids: string[]) {
    this.s.selected = new Set(ids);
    this.s.applyState();
    this.refreshTree();
  }

  private key(e: KeyboardEvent) {
    if ((e.target as El).tagName === "INPUT") return;
    const sel = [...this.s.selected];
    if (e.key === "Escape") return this.measure?.active ? this.toggleMeasure(false) : (this.closeMenu(), this.select([]));
    if (e.key === "f" || e.key === "F") return this.s.fit();
    if ((e.key === "m" || e.key === "M") && this.measure) return this.toggleMeasure();
    if (e.key === "H" && e.shiftKey) return this.run("showAll", []);
    if ((e.key === "h" || e.key === "H") && sel.length) return this.run("hide", sel);
    if ((e.key === "i" || e.key === "I") && sel.length) return this.run("isolate", sel);
  }

  // ------------------------------------------------------------ view operations ---

  run(act: string, ids: string[]) {
    const s = this.s;
    const all = this.doc.items.map((i) => i.id);
    if (act === "hide") ids.forEach((i) => s.hidden.add(i));
    else if (act === "show") ids.forEach((i) => s.hidden.delete(i));
    else if (act === "isolate") s.hidden = new Set(all.filter((i) => !ids.includes(i)));
    else if (act === "ghostOthers") (s.transparent = new Set(all.filter((i) => !ids.includes(i)))), ids.forEach((i) => s.hidden.delete(i));
    else if (act === "ghostThis") ids.forEach((i) => s.transparent.add(i));
    else if (act === "opaque") ids.forEach((i) => s.transparent.delete(i));
    else if (act === "showAll") (s.hidden = new Set()), (s.transparent = new Set());
    else if (act === "zoom") return s.fit(new Set(ids));
    else if (act === "measure") return this.toggleMeasure(true);
    s.applyState();
    this.refreshTree();
  }

  private openMenu(x: number, y: number, ids: string[]) {
    this.closeMenu();
    const s = this.s;
    const none = !ids.length;
    const allHidden = !none && ids.every((i) => s.hidden.has(i));
    const allTr = !none && ids.every((i) => s.transparent.has(i));
    const items: (MenuEntry | null)[] = [
      allHidden ? { label: "表示", act: "show" } : { label: "非表示 (H)", act: "hide", disabled: none },
      { label: "この部品だけ表示 (分離) (I)", act: "isolate", disabled: none },
      { label: "他を半透明に", act: "ghostOthers", disabled: none },
      allTr ? { label: "半透明を解除", act: "opaque" } : { label: "この部品を半透明に", act: "ghostThis", disabled: none },
      { label: "ここにズーム", act: "zoom", disabled: none },
      null,
      ...(this.measure ? [{ label: "測定を開始 (M)", act: "measure" }] : []),
      { label: "選択を解除", fn: () => this.select([]), disabled: none },
      ...(s.hidden.size || s.transparent.size ? [{ label: "すべて表示 (Shift+H)", act: "showAll" }] : []),
    ];
    const m = el("div", { class: "hv-menu", role: "menu" });
    for (const it of items) {
      if (!it) {
        m.append(el("hr"));
        continue;
      }
      const b = btn(it.label, it.label, () => {
        this.closeMenu();
        if (it.fn) it.fn();
        else this.run(it.act!, ids);
      }, { role: "menuitem", ...(it.act ? { "data-act": it.act } : {}) });
      b.disabled = !!it.disabled;
      m.append(b);
    }
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.min(x, window.innerWidth - r.width - 4)}px`;
    m.style.top = `${Math.min(y, window.innerHeight - r.height - 4)}px`;
    this.menuEl = m;
  }

  private closeMenu() {
    this.menuEl?.remove();
    this.menuEl = null;
  }

  applyView(v: HvView) {
    const s = this.s;
    s.setCamera(v.camera, true);
    s.hidden = new Set(v.hidden);
    s.transparent = new Set(v.transparent);
    s.colors = { ...(v.colors ?? {}) };
    const sec = v.sections[0];
    this.sectionUi?.remove();
    this.sectionUi = null;
    s.section = sec ? new Plane(new Vector3(...sec.normal), sec.constant) : null;
    this.setActive("section", !!s.section);
    s.applyState();
    this.refreshTree();
  }

  // ------------------------------------------------------------ side panel ---

  showTab(id: string) {
    this.tab = id;
    this.side.querySelectorAll<El>("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === id));
    this.pane.replaceChildren();
    if (id === "tree") this.renderTree();
    else if (id === "views") this.renderViews();
    else if (id === "markup") this.renderMarkup();
    else if (id === "drawings") this.renderDrawings();
    else this.renderInfo();
  }

  private refreshTree() {
    if (this.tab === "tree") this.showTab("tree");
  }

  private renderTree() {
    const s = this.s;
    type Node = { name: string; kids: Map<string, Node>; items: HvItem[] };
    const root: Node = { name: "", kids: new Map(), items: [] };
    for (const it of this.doc.items) {
      let n = root;
      const path = it.path ?? [];
      for (const p of path[path.length - 1] === it.name ? path.slice(0, -1) : path) {
        if (!n.kids.has(p)) n.kids.set(p, { name: p, kids: new Map(), items: [] });
        n = n.kids.get(p)!;
      }
      n.items.push(it);
    }
    const ids = (n: Node): string[] => [...n.items.map((i) => i.id), ...[...n.kids.values()].flatMap(ids)];
    const eye = (vis: boolean, fn: () => void) => {
      const b = btn(vis ? "👁" : "◌", vis ? "非表示にする" : "表示する", fn, { class: "eye" });
      b.addEventListener("click", (e) => e.stopPropagation());
      return b;
    };
    const row = (cls: string, depth: number, label: string, group: string[], extra: Record<string, string>) => {
      const vis = group.some((i) => !s.hidden.has(i));
      const r = el("div", { class: `hv-row ${cls}${vis ? "" : " off"}${group.length && group.every((i) => s.selected.has(i)) ? " sel" : ""}`, style: `--d:${depth}`, ...extra });
      r.append(eye(vis, () => this.run(vis ? "hide" : "show", group)), el("span", { class: "nm", title: label }, label));
      r.addEventListener("click", (e) => this.select(e.ctrlKey || e.shiftKey ? [...new Set([...s.selected, ...group])] : group));
      r.addEventListener("dblclick", () => s.fit(new Set(group)));
      r.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        if (!group.every((i) => s.selected.has(i))) this.select(group);
        this.openMenu(e.clientX, e.clientY, group);
      });
      this.pane.appendChild(r);
    };
    row("hv-group", 0, this.doc.title, ids(root), { "data-group": "__root" });
    const walk = (n: Node, d: number) => {
      for (const k of n.kids.values()) {
        row("hv-group", d, k.name, ids(k), { "data-group": k.name });
        walk(k, d + 1);
      }
      for (const it of n.items) row("", d, it.name, [it.id], { "data-item": it.id });
    };
    walk(root, 1);
  }

  private renderViews() {
    for (const v of this.doc.views) {
      const r = el("div", { class: "hv-row", "data-view": v.id }, el("span", { class: "nm" }, v.name));
      r.addEventListener("click", () => this.applyView(v));
      this.pane.appendChild(r);
    }
  }

  private renderMarkup() {
    for (const it of this.doc.markup ?? []) {
      const r = el("div", { class: "hv-mk", "data-markup-row": it.id });
      const no = el("b", { style: `background:${STATUS_COLORS[it.status]}` }, String(it.no));
      r.append(no, `${KIND_LABELS[it.kind]} · ${STATUS_LABELS[it.status]} · ${it.author}`, el("div", {}, it.text));
      for (const rep of it.replies) r.append(el("div", { style: "color:#52606d;font-size:12px;margin-left:12px" }, `↳ ${rep.author}: ${rep.text}`));
      r.addEventListener("click", () => this.markup?.goTo(it.id));
      this.pane.appendChild(r);
    }
  }

  private renderDrawings() {
    (this.doc.drawings ?? []).forEach((d, i) => {
      const r = el("div", { class: "hv-row", "data-sheet": String(i) }, el("span", { class: "nm" }, d.name));
      r.addEventListener("click", () => openSheet(this.vp, d));
      this.pane.appendChild(r);
    });
  }

  private renderInfo() {
    const d = this.doc;
    const dl = el("dl", { class: "hv-info" });
    const add = (k: string, v: string) => v && dl.append(el("dt", {}, k), el("dd", {}, v));
    add("タイトル", d.title);
    add("作成者", d.author);
    add("作成日時", new Date(d.created).toLocaleString());
    add("有効期限", d.expires ?? "");
    add("メモ", d.notes);
    add("種類", d.kind === "assembly" ? `アセンブリ (${d.items.length} 部品)` : "パーツ");
    add("測定", d.allowMeasure ? "可" : "不可");
    this.pane.appendChild(dl);
  }
}
