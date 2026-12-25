// 段階 6: direct edit (ダイレクト編集) and plastic part (樹脂部品) feature commands.
import type { App } from "../../app";
import { uid } from "../../core/document";
import { formatNumber } from "../../core/expr";
import type { AxisRef, DirectEditFeature, Feature, PlasticFeature, SketchFeature, SkPoint } from "../../core/types";
import { toast } from "../../ui/dom";
import type { PropertyPanel } from "../../ui/panel";
import { FeatureCommand, type Command } from "../command";
import { facePicks, toggleFace } from "./shared";
import { DraftAnalysisCommand } from "../../analysis/draftUi";
import { DfmCommand } from "../../analysis/dfmUi";

type Mode = DirectEditFeature["mode"];
const MODES: { value: Mode; label: string; tip: string }[] = [
  { value: "deleteFace", label: "面の削除", tip: "選択した面を削除し、周囲の面を延長して閉じます。" },
  { value: "deleteHole", label: "穴の削除", tip: "穴の壁面を 1 つ選ぶと、座ぐり・皿・底面を含む穴全体を埋めます。" },
  { value: "deleteFillet", label: "フィレット / 面取りの削除", tip: "フィレット面 (同じ半径でつながる面) または面取り面を削除し、角を戻します。" },
  { value: "offsetFace", label: "面のオフセット", tip: "平面を法線方向に移動します (+ で肉を足す)。周囲の面が延長されます。" },
  { value: "moveFace", label: "面の移動", tip: "面の組 (穴・ボス・ポケットなど) を平行移動・回転します。周囲の面が追従します。" },
];

export class DirectEditCommand extends FeatureCommand<DirectEditFeature> {
  readonly id = "directEdit";
  private fp: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: DirectEditFeature | null) {
    super(app, existing, () => {
      const id = uid("de");
      return { id, type: "directEdit", name: app.store.nextFeatureName("directEdit"), mode: "deleteFace", faces: [], distance: app.store.addParam(app.store.doc, "1", "mm", id), dx: "0", dy: "0", dz: "0", angle: "0", axis: "Z" };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `ダイレクト編集: ${f.name}` : "ダイレクト編集", "pushpull");
    const p = this.panel;
    const s = p.section("操作");
    const tip = p.note(s, "");
    const setTip = () => (tip.textContent = MODES.find((m) => m.value === this.feature.mode)!.tip);
    setTip();
    p.select(s, "種類", MODES, f.mode, (v) => (this.update((x) => (x.mode = v as Mode)), setTip()));
    this.fp = p.picker(s, "面", "pushpull", () => {}, () => (this.update((x) => (x.faces = [])), this.sync()));
    this.fp.setActive(true);
    const o = p.section("オフセット");
    p.expr(o, "距離", this.expr(f.distance), "mm", (e) => this.setParam(this.feature.distance, e), f.distance);
    const m = p.section("移動");
    p.expr(m, "X", f.dx, "mm", (e) => this.update((x) => (x.dx = e)));
    p.expr(m, "Y", f.dy, "mm", (e) => this.update((x) => (x.dy = e)));
    p.expr(m, "Z", f.dz, "mm", (e) => this.update((x) => (x.dz = e)));
    p.expr(m, "回転", f.angle, "deg", (e) => this.update((x) => (x.angle = e)));
    p.select(m, "回転軸", ["X", "Y", "Z"].map((a) => ({ value: a, label: `${a} 軸 (面の中心を通る)` })), f.axis, (v) => this.update((x) => (x.axis = v as AxisRef)));
    p.note(m, "履歴のない読み込み形状 (STEP など) にも使えます。編集はフィーチャとして記録され、再計算されます。");
    app.vp.pickKinds = new Set(["face"]);
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const pk = vp.pick(e);
        const r = pk && app.faceRef(pk);
        if (!r) return;
        this.update((x) => toggleFace(x.faces, r));
        this.sync();
      },
    };
    this.sync();
    app.status("編集する面をクリック");
  }
  private sync() {
    const f = this.feature;
    this.fp.setCount(f.faces.length, f.faces.length ? `${f.faces.length} 面` : "面を選択");
    this.app.vp.setSelection(facePicks(this.app, f.faces));
  }
  captureBefore() {
    return this.featureId;
  }
  override onRegen() {
    super.onRegen();
    this.sync();
  }
}

type Kind = PlasticFeature["kind"];
const KINDS: { value: Kind; label: string }[] = [
  { value: "boss", label: "ボス (ねじ止め)" },
  { value: "snap", label: "スナップフィット (フック)" },
  { value: "lip", label: "リップ (合わせ面の凸)" },
  { value: "groove", label: "溝 (合わせ面の凹)" },
];
/** Field labels and typical values (a, b, c, d, e) per kind. */
const FIELDS: Record<Kind, [string, string][]> = {
  boss: [["外径", "8"], ["下穴径", "2.5"], ["高さ", "10"], ["下穴深さ", "8"]],
  snap: [["腕の長さ", "12"], ["腕の厚さ", "1.5"], ["幅", "6"], ["フックの掛かり", "1"], ["フックの長さ", "3"]],
  lip: [["幅", "1"], ["高さ", "1.5"]],
  groove: [["幅", "1"], ["深さ", "1.5"]],
};

export class PlasticCommand extends FeatureCommand<PlasticFeature> {
  readonly id = "plastic";
  private fp: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: PlasticFeature | null) {
    const sketches = app.store.doc.features.filter((x): x is SketchFeature => x.type === "sketch");
    const pre = [...app.browserSelection].find((id) => sketches.some((s) => s.id === id)) ?? sketches.at(-1)?.id ?? "";
    const pt = app.store.feature<SketchFeature>(pre)?.entities.find((e): e is SkPoint => e.type === "point" && !e.ref);
    super(app, existing, () => {
      const id = uid("pl");
      const P = (e: string, u: "mm" | "deg" = "mm") => app.store.addParam(app.store.doc, e, u, id);
      const v = FIELDS.boss;
      return { id, type: "plastic", name: app.store.nextFeatureName("plastic"), kind: "boss", sketch: pre, x: P(formatNumber(pt?.x ?? 0, 3)), y: P(formatNumber(pt?.y ?? 0, 3)), faces: [], a: P(v[0][1]), b: P(v[1][1]), c: P(v[2][1]), d: P(v[3][1]), e: P("3"), angle: P("0", "deg") };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `樹脂フィーチャ: ${f.name}` : "樹脂フィーチャ", "rib");
    const p = this.panel;
    const s = p.section("種類");
    p.select(s, "フィーチャ", KINDS, f.kind, (v) => this.setKind(v as Kind));
    const pos = p.section("配置");
    p.select(pos, "スケッチ (配置面)", sketches.map((k) => ({ value: k.id, label: k.name })), f.sketch, (v) => this.update((x) => (x.sketch = v)));
    p.expr(pos, "位置 X", this.expr(f.x), "mm", (e) => this.setParam(this.feature.x, e), f.x);
    p.expr(pos, "位置 Y", this.expr(f.y), "mm", (e) => this.setParam(this.feature.y, e), f.y);
    p.expr(pos, "向き (スナップ)", this.expr(f.angle), "deg", (e) => this.setParam(this.feature.angle, e), f.angle);
    this.fp = p.picker(pos, "合わせ面 (リップ / 溝)", "rib", () => {}, () => (this.update((x) => (x.faces = [])), this.sync()));
    const dim = p.section("寸法");
    const keys = ["a", "b", "c", "d", "e"] as const;
    keys.forEach((k, i) => {
      const lab = FIELDS[f.kind][i]?.[0] ?? `寸法 ${i + 1}`;
      p.expr(dim, lab, this.expr(f[k]), "mm", (e) => this.setParam(this.feature[k], e), f[k]);
    });
    p.note(dim, "ボス: 外径・下穴径・高さ・下穴深さ / スナップ: 腕の長さ・厚さ・幅・掛かり・フック長さ / リップ・溝: 幅・高さ (深さ)。種類を変えると代表値が入ります。");
    app.vp.pickKinds = new Set(["face"]);
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        if (this.feature.kind !== "lip" && this.feature.kind !== "groove") return;
        const pk = vp.pick(e);
        const r = pk && app.faceRef(pk);
        if (!r) return;
        if (app.pickBodies[pk!.body]?.faces[pk!.index]?.type !== "PLANE") return void toast("合わせ面には平面を選択してください", "warn");
        this.update((x) => (x.faces = [r]));
        this.sync();
      },
    };
    this.sync();
    if (!sketches.length) toast("配置用のスケッチがありません (ボス・スナップ)。面上にスケッチを作成してください", "info");
    app.status("種類と位置・寸法を入力");
  }
  private setKind(k: Kind) {
    this.update((x) => (x.kind = k));
    const keys = ["a", "b", "c", "d", "e"] as const;
    FIELDS[k].forEach(([, v], i) => this.setParam(this.feature[keys[i]], v));
    this.sync();
  }
  private sync() {
    const f = this.feature;
    const lip = f.kind === "lip" || f.kind === "groove";
    this.fp.setActive(lip);
    this.fp.setCount(f.faces.length, f.faces.length ? "平面" : "平面を選択");
    this.app.vp.setSelection(facePicks(this.app, f.faces));
  }
  captureBefore() {
    return this.featureId;
  }
  override onRegen() {
    super.onRegen();
    this.sync();
  }
}

export const SPECIAL_COMMAND_INFO = {
  directEdit: { id: "directEdit", label: "ダイレクト編集", icon: "pushpull" },
  plastic: { id: "plastic", label: "樹脂フィーチャ", icon: "rib" },
  draftcheck: { id: "draftcheck", label: "勾配解析", icon: "draft" },
  dfm: { id: "dfm", label: "加工しやすさ判定", icon: "printcheck" },
};

/** Feature commands of this module (registry hook in commands/features.ts). */
export function makeSpecialCommand(app: App, id: string, f: Feature | null): Command | null {
  if (id === "directEdit") return new DirectEditCommand(app, f as DirectEditFeature | null);
  if (id === "plastic") return new PlasticCommand(app, f as PlasticFeature | null);
  if (id === "draftcheck") return new DraftAnalysisCommand(app);
  if (id === "dfm") return new DfmCommand(app);
  return null;
}
