import type { App } from "../../app";
import { uid } from "../../core/document";
import type { AxisRef, MirrorFeature, PatternFeature } from "../../core/types";
import { toast } from "../../ui/dom";
import { PropertyPanel } from "../../ui/panel";
import { FeatureCommand } from "../command";
import { pickedSurface, surfaceLabel, surfacePicks } from "../surface";
import { isSurfaceFeature } from "../../core/surfaceResolve";

// Patterns (rectangular / circular) and mirror.

const AXIS_OPTS = [
  { value: "X", label: "X 軸" },
  { value: "Y", label: "Y 軸" },
  { value: "Z", label: "Z 軸" },
];

const PATTERN_SOLID_TYPES = ["extrude", "revolve", "hole", "box", "cylinder", "sphere", "torus"];

abstract class FeatureListCommand<F extends PatternFeature | MirrorFeature> extends FeatureCommand<F> {
  protected featPick!: ReturnType<PropertyPanel["picker"]>;

  /** Solid features (extrude / revolve / hole / primitives), surface features, or pattern / mirror features that made surface copies. */
  protected patternable(id: string): boolean {
    const f = this.app.store.feature(id);
    if (!f || id === this.featureId) return false;
    if (PATTERN_SOLID_TYPES.includes(f.type) || isSurfaceFeature(f)) return true;
    return ["rectPattern", "circPattern", "mirror"].includes(f.type) && this.app.pickBodies.some((b) => b.surface?.startsWith(`${id}#`));
  }

  private toggle(id: string) {
    this.update((x) => {
      const k = x.features.indexOf(id);
      if (k >= 0) x.features.splice(k, 1);
      else x.features.push(id);
    });
    this.app.browserSelection = new Set(this.feature.features);
    this.app.browser.render();
    this.refreshCount();
  }

  onBrowserSelect(id: string): boolean {
    if (id === this.featureId || !this.app.store.feature(id)) return true;
    if (!this.patternable(id)) {
      toast("押し出し・回転・穴・プリミティブ、またはサーフェスのフィーチャを選択してください", "info");
      return true;
    }
    this.toggle(id);
    return true;
  }

  protected refreshCount() {
    const names = this.feature.features.map((id) => (this.app.store.feature(id.split("#")[0]) ? surfaceLabel(this.app, id) : "")).filter(Boolean);
    this.featPick.setCount(names.length, names.length ? names.join(", ") : "ブラウザまたはサーフェスをクリック");
    this.app.vp.setSelection(surfacePicks(this.app, this.feature.features));
  }

  protected initialFeatures(): string[] {
    return [...this.app.browserSelection].filter((id) => this.patternable(id));
  }

  protected setupFeatures(sec: HTMLElement) {
    this.featPick = this.panel.picker(sec, "フィーチャ", "part", () => {});
    this.featPick.setActive(true);
    this.panel.note(sec, "サーフェスはビューでクリックしても選べます。サーフェスのコピーは新しいサーフェス (名前 #番号) になり、トリム・ステッチ・厚み付けで使えます。");
    this.app.vp.pickKinds = new Set(["face"]);
    this.app.vp.pickFilter = (pk) => !!this.app.pickBodies[pk.body]?.surface;
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const id = pickedSurface(this.app, vp.pick(e));
        if (id && !id.startsWith(`${this.featureId}#`) && id !== this.featureId) return void this.toggle(id);
        // a click on a solid face selects nothing here (solid features are chosen in the
        // browser): say so instead of silently ignoring the click
        const f = vp.pickFilter;
        vp.pickFilter = null;
        const raw = vp.pick(e);
        vp.pickFilter = f;
        if (raw?.kind === "face" && !this.app.pickBodies[raw.body]?.surface)
          toast("ソリッドのフィーチャ (押し出し・穴など) は、左のモデル ブラウザでクリックして選択します", "info", 4000);
      },
    };
    this.refreshCount();
    this.app.browserSelection = new Set(this.feature.features);
    this.app.browser.render();
    this.app.status("パターン化するフィーチャをモデル ブラウザでクリック (サーフェスはビューでもクリックできます)");
  }

  captureBefore() {
    return this.featureId;
  }
  override onRegen() {
    super.onRegen();
    if (this.featPick) this.refreshCount();
  }

  override cancel() {
    super.cancel();
    this.app.browserSelection.clear();
  }
  override ok() {
    super.ok();
    this.app.browserSelection.clear();
  }
}

export class RectPatternCommand extends FeatureListCommand<PatternFeature> {
  readonly id = "rectPattern";
  constructor(app: App, existing: PatternFeature | null) {
    super(app, existing, () => {
      const id = uid("rp");
      const P = (e: string) => app.store.addParam(app.store.doc, e, "ul", id);
      const M = (e: string) => app.store.addParam(app.store.doc, e, "mm", id);
      return {
        id,
        type: "rectPattern",
        name: app.store.nextFeatureName("rectPattern"),
        features: [],
        axis: "X",
        count: P("3"),
        spacing: M("20"),
        axis2: "",
        count2: P("2"),
        spacing2: M("20"),
        flip: false,
      };
    });
    if (!this.editing) this.update((f) => (f.features = this.initialFeatures()));
    const f = this.feature;
    this.openPanel(this.editing ? `矩形状パターン: ${f.name}` : "矩形状パターン", "rectPattern");
    const p = this.panel;
    this.setupFeatures(p.section("フィーチャ"));
    const d1 = p.section("方向 1");
    p.select(d1, "方向", AXIS_OPTS, f.axis, (v) => this.update((x) => (x.axis = v as AxisRef)));
    p.checkbox(d1, "反転", f.flip, (v) => this.update((x) => (x.flip = v)));
    p.expr(d1, "数", this.expr(f.count), "個", (e) => this.setParam(this.feature.count, e), f.count);
    p.expr(d1, "間隔", this.expr(f.spacing), "mm", (e) => this.setParam(this.feature.spacing, e), f.spacing);
    const d2 = p.section("方向 2", !f.axis2);
    p.select(d2, "方向", [{ value: "", label: "なし" }, ...AXIS_OPTS], f.axis2 ?? "", (v) => this.update((x) => (x.axis2 = v as AxisRef | "")));
    p.expr(d2, "数", this.expr(f.count2), "個", (e) => this.setParam(this.feature.count2, e), f.count2);
    p.expr(d2, "間隔", this.expr(f.spacing2), "mm", (e) => this.setParam(this.feature.spacing2, e), f.spacing2);
  }
}

export class CircPatternCommand extends FeatureListCommand<PatternFeature> {
  readonly id = "circPattern";
  constructor(app: App, existing: PatternFeature | null) {
    super(app, existing, () => {
      const id = uid("cp");
      return {
        id,
        type: "circPattern",
        name: app.store.nextFeatureName("circPattern"),
        features: [],
        axis: "Y",
        count: app.store.addParam(app.store.doc, "6", "ul", id),
        spacing: app.store.addParam(app.store.doc, "360", "deg", id),
        count2: "1",
        spacing2: "0",
        flip: false,
      };
    });
    if (!this.editing) this.update((f) => (f.features = this.initialFeatures()));
    const f = this.feature;
    this.openPanel(this.editing ? `円形状パターン: ${f.name}` : "円形状パターン", "circPattern");
    const p = this.panel;
    this.setupFeatures(p.section("フィーチャ"));
    const s = p.section("配置");
    p.select(s, "回転軸", AXIS_OPTS, f.axis, (v) => this.update((x) => (x.axis = v as AxisRef)));
    p.checkbox(s, "反転", f.flip, (v) => this.update((x) => (x.flip = v)));
    p.expr(s, "数", this.expr(f.count), "個", (e) => this.setParam(this.feature.count, e), f.count);
    p.expr(s, "角度", this.expr(f.spacing), "deg", (e) => this.setParam(this.feature.spacing, e), f.spacing);
  }
}

export class MirrorCommand extends FeatureListCommand<MirrorFeature> {
  readonly id = "mirror";
  constructor(app: App, existing: MirrorFeature | null) {
    super(app, existing, () => {
      const id = uid("mi");
      return { id, type: "mirror", name: app.store.nextFeatureName("mirror"), features: [], plane: "YZ", offset: app.store.addParam(app.store.doc, "0", "mm", id) };
    });
    if (!this.editing) this.update((f) => (f.features = this.initialFeatures()));
    const f = this.feature;
    this.openPanel(this.editing ? `ミラー: ${f.name}` : "ミラー", "mirror");
    const p = this.panel;
    this.setupFeatures(p.section("フィーチャ"));
    const s = p.section("ミラー平面");
    p.select(
      s,
      "平面",
      [
        { value: "YZ", label: "YZ 平面" },
        { value: "XZ", label: "XZ 平面" },
        { value: "XY", label: "XY 平面" },
      ],
      f.plane,
      (v) => this.update((x) => (x.plane = v as MirrorFeature["plane"])),
    );
    p.expr(s, "オフセット", this.expr(f.offset), "mm", (e) => this.setParam(this.feature.offset, e), f.offset);
  }
}
