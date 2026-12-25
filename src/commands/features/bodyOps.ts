import type { App } from "../../app";
import { featureSketchRefs, uid } from "../../core/document";
import { formatNumber } from "../../core/expr";
import { planeToWorld } from "../../core/resolve";
import type { BoolOp, SplitFeature, RibFeature, FrameFeature, CoilFeature, EmbossFeature, ThickenFeature, SketchFeature, SkLine, SkPoint, Vec2, WorkPlaneFeature } from "../../core/types";
import { download, h, toast } from "../../ui/dom";
import { cutList, cutListCsv, findSize, loopArea, sectionHalf, sectionShape, STEEL, unitMass, type SectionKind } from "../../library/steel";
import { evalWith } from "../../core/params";
import { PropertyPanel } from "../../ui/panel";
import type { Pick } from "../../viewer/viewport";
import { FeatureCommand } from "../command";
import { pickedSurface, surfaceChoices, surfaceLabel } from "../surface";
import { OPS, facePicks, profileSketches, toggleFace } from "./shared";

// Body features: coil, emboss, frame, thicken, split and rib.

export class CoilCommand extends FeatureCommand<CoilFeature> {
  readonly id = "coil";
  constructor(app: App, existing: CoilFeature | null) {
    const sketches = profileSketches(app);
    const pre = [...app.browserSelection].find((id) => sketches.some((s) => s.id === id)) ?? sketches.at(-1)?.id ?? "";
    const axisOf = (id: string) => app.store.feature<SketchFeature>(id)?.entities.find((e) => e.type === "line" && e.construction)?.id ?? "Y";
    super(app, existing, () => {
      const id = uid("co");
      const P = (e: string, u: "mm" | "ul" = "mm") => app.store.addParam(app.store.doc, e, u, id);
      return { id, type: "coil", name: app.store.nextFeatureName("coil"), sketch: pre, profiles: [], axis: pre ? axisOf(pre) : "Y", pitch: P("10"), turns: P("5", "ul"), leftHand: false, op: app.hasBodies() ? "join" : "new" };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `コイル: ${f.name}` : "コイル", "coil", true);
    const p = this.panel;
    const inp = p.section("入力ジオメトリ");
    let axisSel: HTMLSelectElement;
    const axisOptions = () => {
      const sk = app.store.feature<SketchFeature>(this.feature.sketch);
      const lines = sk?.entities.filter((e) => e.type === "line") ?? [];
      return [{ value: "X", label: "スケッチ X 軸" }, { value: "Y", label: "スケッチ Y 軸" }, ...app.store.doc.features.filter((x) => x.type === "workaxis").map((x) => ({ value: `wa:${x.id}`, label: x.name })), ...lines.map((l, i) => ({ value: l.id, label: `${l.construction ? "中心線" : "線分"} ${i + 1}` }))];
    };
    p.select(inp, "スケッチ", sketches.map((s) => ({ value: s.id, label: s.name })), f.sketch, (v) => {
      this.update((x) => ((x.sketch = v), (x.axis = axisOf(v))));
      axisSel.innerHTML = "";
      for (const o of axisOptions()) axisSel.appendChild(h("option", { value: o.value, selected: o.value === this.feature.axis }, o.label));
    });
    axisSel = p.select(inp, "軸", axisOptions(), f.axis, (v) => this.update((x) => (x.axis = v)));
    p.note(inp, "スケッチの閉じたプロファイル (円など) を、軸の周りにらせん状に掃引します。軸は中心線を 1 本引いておくと自動で選ばれます。");
    const sh = p.section("コイル");
    p.expr(sh, "ピッチ", this.expr(f.pitch), "mm", (e) => this.setParam(this.feature.pitch, e), f.pitch);
    p.expr(sh, "回転数", this.expr(f.turns), "", (e) => this.setParam(this.feature.turns, e), f.turns);
    p.checkbox(sh, "左巻き", f.leftHand, (v) => this.update((x) => (x.leftHand = v)));
    p.select(sh, "操作", [{ value: "new", label: "新規ソリッド" }, { value: "join", label: "接合" }, { value: "cut", label: "切り取り (ねじ溝など)" }], f.op, (v) => this.update((x) => (x.op = v as BoolOp)));
    app.status("コイルのプロファイル・軸・ピッチを指定");
  }
  captureBefore() {
    return this.featureId;
  }
}

export class EmbossCommand extends FeatureCommand<EmbossFeature> {
  readonly id = "emboss";
  constructor(app: App, existing: EmbossFeature | null) {
    const sketches = app.store.doc.features.filter((x): x is SketchFeature => x.type === "sketch");
    const pre = [...app.browserSelection].find((id) => sketches.some((s) => s.id === id)) ?? sketches.at(-1)?.id ?? "";
    const pt = app.store.feature<SketchFeature>(pre)?.entities.find((e): e is SkPoint => e.type === "point" && !e.ref);
    super(app, existing, () => {
      const id = uid("em");
      const P = (e: string, u: "mm" | "deg" = "mm") => app.store.addParam(app.store.doc, e, u, id);
      return { id, type: "emboss", name: app.store.nextFeatureName("emboss"), sketch: pre, text: "TEXT", x: P(formatNumber(pt?.x ?? 0, 3)), y: P(formatNumber(pt?.y ?? 0, 3)), size: P("10"), depth: P("1"), angle: P("0", "deg"), op: "cut" };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `文字: ${f.name}` : "文字 (エンボス / 刻印)", "emboss", true);
    const p = this.panel;
    const s = p.section("文字");
    p.select(s, "スケッチ (配置面)", sketches.map((k) => ({ value: k.id, label: k.name })), f.sketch, (v) => this.update((x) => (x.sketch = v)));
    const ti = h("textarea", { class: "field-input", rows: "2", "data-k": "emboss-text" }, f.text) as HTMLTextAreaElement;
    ti.addEventListener("input", () => this.update((x) => (x.text = ti.value)));
    s.appendChild(h("label", { class: "field" }, h("span", { class: "field-label" }, "文字列"), h("span", { class: "field-ctl" }, ti)));
    p.expr(s, "位置 X", this.expr(f.x), "mm", (e) => this.setParam(this.feature.x, e), f.x);
    p.expr(s, "位置 Y", this.expr(f.y), "mm", (e) => this.setParam(this.feature.y, e), f.y);
    p.expr(s, "文字の高さ", this.expr(f.size), "mm", (e) => this.setParam(this.feature.size, e), f.size);
    p.expr(s, "回転", this.expr(f.angle), "deg", (e) => this.setParam(this.feature.angle, e), f.angle);
    const o = p.section("形状");
    p.expr(o, "深さ / 高さ", this.expr(f.depth), "mm", (e) => this.setParam(this.feature.depth, e), f.depth);
    p.select(o, "種類", [{ value: "cut", label: "刻印 (彫り込み)" }, { value: "join", label: "エンボス (浮き出し)" }], f.op, (v) => this.update((x) => (x.op = v as "join" | "cut")));
    p.note(o, "スケッチ平面上の位置 (文字の左下) に、日本語を含む文字を IPA P ゴシック体で作成します。");
    app.status("文字列と位置を入力");
  }
  captureBefore() {
    return this.featureId;
  }
}

export class FrameCommand extends FeatureCommand<FrameFeature> {
  readonly id = "frame";
  private listHost!: HTMLElement;
  constructor(app: App, existing: FrameFeature | null) {
    const doc = app.store.doc;
    const consumed = new Set(doc.features.flatMap(featureSketchRefs));
    const withLines = doc.features.filter((x): x is SketchFeature => x.type === "sketch" && x.entities.some((e) => e.type === "line" && !e.construction && !e.ref));
    const sel = [...app.browserSelection].filter((id) => withLines.some((s) => s.id === id));
    const pre = sel.length ? sel : withLines.filter((s) => !consumed.has(s.id)).slice(-1).map((s) => s.id);
    super(app, existing, () => {
      const id = uid("fr");
      return { id, type: "frame", name: app.store.nextFeatureName("frame"), sketches: pre, section: "sqtube", size: STEEL[0].sizes[3].name, miter: true, rotate: app.store.addParam(app.store.doc, "0", "deg", id) };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `フレーム: ${f.name}` : "フレーム ジェネレータ", "frame");
    const p = this.panel;
    const sk = p.section("骨組み");
    for (const s of withLines) p.checkbox(sk, s.name, this.feature.sketches.includes(s.id), (v) => this.update((x) => (x.sketches = v ? [...x.sketches, s.id] : x.sketches.filter((k) => k !== s.id))));
    p.note(sk, "スケッチの線分 (構築線以外) が部材の中心線になります。複数のスケッチで立体的な骨組みも作れます。");
    const sec = p.section("断面");
    let sizeSel: HTMLSelectElement;
    const sizes = () => STEEL.find((s) => s.kind === this.feature.section)!.sizes.map((z) => ({ value: z.name, label: z.name }));
    p.select(sec, "規格", STEEL.map((s) => ({ value: s.kind, label: `${s.label} (${s.std})` })), f.section, (v) => {
      const first = STEEL.find((s) => s.kind === v)!.sizes[2]?.name ?? "";
      this.update((x) => ((x.section = v as SectionKind), (x.size = first)));
      sizeSel.innerHTML = "";
      for (const o of sizes()) sizeSel.appendChild(h("option", { value: o.value, selected: o.value === first }, o.label));
    });
    sizeSel = p.select(sec, "サイズ", sizes(), f.size, (v) => this.update((x) => (x.size = v)));
    p.expr(sec, "断面の回転", this.expr(f.rotate), "deg", (e) => this.setParam(this.feature.rotate, e), f.rotate);
    p.checkbox(sec, "端部を留め継ぎ (マイター)", f.miter, (v) => this.update((x) => (x.miter = v)));
    p.checkbox(sec, "突き合わせ (マイターなしのとき)", !!f.butt, (v) => this.update((x) => (x.butt = v)));
    const ex = p.section("端板・ガセット");
    p.expr(ex, "端板の厚さ (0 = なし)", f.endCap ?? "0", "mm", (e) => this.update((x) => (x.endCap = e)));
    p.expr(ex, "ガセットの脚長 (0 = なし)", f.gusset ?? "0", "mm", (e) => this.update((x) => (x.gusset = e)));
    p.note(ex, "端板は他の部材とつながらない端に、ガセット (厚さ 6 mm) は 2 本の部材が角度をなす角に付きます。");
    const cl = p.section("部材表 (切断リスト)");
    this.listHost = h("div", { class: "cutlist" });
    cl.appendChild(this.listHost);
    this.renderList();
    if (!withLines.length) toast("線分を含むスケッチがありません。骨組みの線をスケッチしてください", "warn");
    app.status("骨組みのスケッチと鋼材の断面を選択");
  }
  protected override update(fn: (f: FrameFeature) => void) {
    super.update(fn);
    this.renderList?.();
  }
  private renderList() {
    if (!this.listHost) return;
    const f = this.feature;
    const doc = this.app.store.doc;
    const z = findSize(f.section, f.size);
    this.listHost.innerHTML = "";
    if (!z) return;
    const members = f.sketches.flatMap((id) => {
      const s = doc.features.find((x) => x.id === id) as SketchFeature | undefined;
      if (!s) return [];
      const pts = new Map(s.entities.filter((e): e is SkPoint => e.type === "point").map((q) => [q.id, [q.x, q.y] as Vec2]));
      return s.entities.filter((e): e is SkLine => e.type === "line" && !e.construction && !e.ref).map((l) => ({ a: planeToWorld(s.plane, pts.get(l.p1)!), b: planeToWorld(s.plane, pts.get(l.p2)!) }));
    });
    const shape = sectionShape(f.section, z.d);
    const area = shape.area;
    const v = (e: string | undefined) => {
      try {
        return e ? evalWith(this.app.values(), e) : 0;
      } catch {
        return 0;
      }
    };
    const rows = cutList(members, f.size, area, f.miter, { butt: f.butt, half: sectionHalf(shape.outer), cap: v(f.endCap), capArea: loopArea(shape.outer), gusset: v(f.gusset) });
    const total = rows.reduce((s, r) => s + r.mass, 0), totalL = rows.filter((r) => r.section === f.size).reduce((s, r) => s + r.length * r.qty, 0);
    const tbl = h("table", { class: "cutlist-table" }, h("tr", {}, h("th", {}, "断面"), h("th", {}, "長さ"), h("th", {}, "端部角度"), h("th", {}, "数量"), h("th", {}, "質量 kg")));
    for (const r of rows) tbl.appendChild(h("tr", {}, h("td", {}, r.section), h("td", {}, formatNumber(r.length, 1)), h("td", {}, r.angles.map((a) => (a ? `${a}°` : "直角")).join(" / ")), h("td", {}, String(r.qty)), h("td", {}, formatNumber(r.mass, 2))));
    this.listHost.append(
      tbl,
      h("div", { class: "cutlist-sum", "data-k": "cutlist-total" }, `合計: ${members.length} 本 / 総延長 ${formatNumber(totalL, 0)} mm / ${formatNumber(total, 2)} kg (単位質量 ${formatNumber(unitMass(area), 2)} kg/m)`),
      h("button", { class: "btn", onClick: () => {
        download(`${doc.name}_部材表.csv`, "\ufeff" + cutListCsv(rows), "text/csv");
      } }, "CSV 書き出し"),
    );
  }
  captureBefore() {
    return this.featureId;
  }
}

export class ThickenCommand extends FeatureCommand<ThickenFeature> {
  readonly id = "thicken";
  private fp: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: ThickenFeature | null) {
    super(app, existing, () => {
      const id = uid("tk");
      return { id, type: "thicken", name: app.store.nextFeatureName("thicken"), faces: [], distance: app.store.addParam(app.store.doc, "2", "mm", id), flip: false, op: "join" };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `厚み付け: ${f.name}` : "厚み付け", "thicken", true);
    const p = this.panel;
    const sec = p.section("面");
    // surface modelling: thicken a whole surface body into a solid
    const surfs = surfaceChoices(app, this.featureId);
    if (f.surface && !surfs.some((s) => s.id === f.surface)) surfs.push({ id: f.surface, name: surfaceLabel(app, f.surface) });
    if (surfs.length || f.surface) {
      this.srcSel = p.select(sec, "対象", [{ value: "", label: "ソリッドの平面" }, ...surfs.map((s) => ({ value: s.id, label: `サーフェス: ${s.name}` }))], f.surface ?? "", (v) => this.setSurface(v));
    }
    this.fp = p.picker(sec, "面", "thicken", () => {}, () => (this.update((x) => (x.faces = [])), this.sync()));
    this.fp.setActive(true);
    p.expr(sec, "厚さ", this.expr(f.distance), "mm", (e) => this.setParam(this.feature.distance, e), f.distance);
    p.checkbox(sec, "内側に厚みをつける", f.flip, (v) => this.update((x) => (x.flip = v)));
    p.toggles(sec, "ブール演算", OPS, f.op, (v) => this.update((x) => (x.op = v as BoolOp)));
    app.vp.pickKinds = new Set(["face"]);
    app.vp.pickFilter = (pk) => !!app.pickBodies[pk.body]?.surface || app.pickBodies[pk.body]?.faces[pk.index]?.type === "PLANE";
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const pk = vp.pick(e);
        const sid = pickedSurface(app, pk);
        if (sid) return void this.setSurface(sid);
        const r = pk && app.faceRef(pk);
        if (!r) return;
        if (this.feature.surface) this.setSurface("");
        this.update((x) => toggleFace(x.faces, r));
        this.sync();
      },
    };
    this.sync();
    app.status("厚みをつける平面、またはサーフェスをクリック");
  }
  private srcSel?: HTMLSelectElement;
  private setSurface(id: string) {
    this.update((x) => {
      if (id) (x.surface = id), (x.faces = []);
      else delete x.surface;
    });
    if (this.srcSel) this.srcSel.value = id;
    this.sync();
  }
  private sync() {
    const f = this.feature;
    const n = f.faces.length;
    if (f.surface) {
      this.fp.setCount(1, surfaceLabel(this.app, f.surface));
      const sel: Pick[] = [];
      this.app.pickBodies.forEach((b, bi) => b.surface === f.surface && b.faces.forEach((fc, fi) => sel.push({ kind: "face", body: bi, index: fi, point: fc.center })));
      this.app.vp.setSelection(sel);
      return;
    }
    this.fp.setCount(n, n ? `${n} 面` : "平面を選択");
    this.app.vp.setSelection(facePicks(this.app, this.feature.faces));
  }
  captureBefore() {
    return this.featureId;
  }
  override onRegen() {
    super.onRegen();
    this.sync();
  }
}

export class SplitCommand extends FeatureCommand<SplitFeature> {
  readonly id = "split";
  private fp: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: SplitFeature | null) {
    super(app, existing, () => ({ id: uid("sp"), type: "split", name: app.store.nextFeatureName("split"), tool: { kind: "origin", key: "YZ" }, keep: "positive" }));
    const f = this.feature;
    this.openPanel(this.editing ? `分割: ${f.name}` : "分割", "split");
    const p = this.panel;
    const sec = p.section("分割ツール");
    const wps = app.store.doc.features.filter((x): x is WorkPlaneFeature => x.type === "workplane");
    const opts = [
      { value: "origin:YZ", label: "YZ 平面" },
      { value: "origin:XZ", label: "XZ 平面" },
      { value: "origin:XY", label: "XY 平面" },
      ...wps.map((w) => ({ value: `wp:${w.id}`, label: w.name })),
      { value: "face", label: "モデルの平面をクリック…" },
    ];
    const t = f.tool;
    const cur = t.kind === "origin" ? `origin:${t.key}` : t.kind === "workplane" ? `wp:${t.id}` : "face";
    p.select(sec, "平面", opts, cur, (v) => {
      if (v.startsWith("origin:")) this.update((x) => (x.tool = { kind: "origin", key: v.slice(7) as "XY" }));
      else if (v.startsWith("wp:")) this.update((x) => (x.tool = { kind: "workplane", id: v.slice(3) }));
      this.fp.setActive(v === "face");
      this.sync();
    });
    this.fp = p.picker(sec, "平面", "split", () => this.fp.setActive(true));
    this.fp.setActive(cur === "face");
    p.select(
      sec,
      "残す側",
      [
        { value: "positive", label: "法線の正の側" },
        { value: "negative", label: "法線の負の側" },
        { value: "both", label: "両方 (2 つのボディに分割)" },
      ],
      f.keep,
      (v) => this.update((x) => (x.keep = v as SplitFeature["keep"])),
    );
    app.vp.pickKinds = new Set(["face"]);
    app.vp.pickFilter = (pk) => app.pickBodies[pk.body]?.faces[pk.index]?.type === "PLANE";
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const pk = vp.pick(e);
        const r = pk && app.faceRef(pk);
        if (!r) return;
        this.update((x) => (x.tool = { kind: "face", face: r }));
        this.sync();
      },
    };
    this.sync();
    app.status("分割する平面を選択 (原点平面・作業平面・モデルの平面)");
  }
  private sync() {
    const t = this.feature.tool;
    this.fp.setCount(t.kind === "face" ? 1 : 0, t.kind === "face" ? "平面" : "—");
    this.app.vp.setSelection(t.kind === "face" ? facePicks(this.app, [t.face]) : []);
  }
  captureBefore() {
    return this.featureId;
  }
}

export class RibCommand extends FeatureCommand<RibFeature> {
  readonly id = "rib";
  constructor(app: App, existing: RibFeature | null) {
    const doc = app.store.doc;
    const consumed = new Set(doc.features.flatMap(featureSketchRefs));
    const withLines = doc.features.filter((x): x is SketchFeature => x.type === "sketch" && x.entities.some((e) => e.type === "line" && !e.construction && !e.ref));
    const pre = [...app.browserSelection].find((id) => withLines.some((s) => s.id === id)) ?? withLines.filter((s) => !consumed.has(s.id)).at(-1)?.id ?? "";
    super(app, existing, () => {
      const id = uid("rb");
      return { id, type: "rib", name: app.store.nextFeatureName("rib"), sketch: pre, lines: [], thickness: app.store.addParam(app.store.doc, "3", "mm", id), flip: false };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `リブ: ${f.name}` : "リブ", "rib");
    const p = this.panel;
    const sec = p.section("プロファイル");
    p.select(sec, "スケッチ", [{ value: "", label: "— 選択 —" }, ...withLines.map((s) => ({ value: s.id, label: s.name }))], f.sketch, (v) => this.update((x) => (x.sketch = v)));
    p.note(sec, "開いた線分 (L 字の内側に引いた斜線など) から、線とボディの間を埋める補強リブを作ります。リブはスケッチ平面に対して対称の厚みになります。");
    const sh = p.section("形状");
    p.expr(sh, "厚さ", this.expr(f.thickness), "mm", (e) => this.setParam(this.feature.thickness, e), f.thickness);
    p.checkbox(sh, "反対側を埋める", f.flip, (v) => this.update((x) => (x.flip = v)));
    if (!withLines.length) toast("線分を含むスケッチがありません。リブの線をスケッチしてください", "warn");
    app.status("リブのスケッチを選択して厚さを入力");
  }
  captureBefore() {
    return this.featureId;
  }
}
