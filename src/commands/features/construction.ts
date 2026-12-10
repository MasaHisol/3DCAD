import type { App } from "../../app";
import { ORIGIN_PLANES, uid } from "../../core/document";
import { formatNumber } from "../../core/expr";
import { worldToPlane } from "../../core/resolve";
import type { BoolOp, MoveFeature, PrimitiveFeature, Vec3, WorkPlaneFeature, WorkAxisFeature, WorkPointFeature } from "../../core/types";
import { toast } from "../../ui/dom";
import { PropertyPanel, type ExprField } from "../../ui/panel";
import type { Pick, ToolHandler } from "../../viewer/viewport";
import { FeatureCommand, type Command } from "../command";
import { pickedSurface, surfaceLabel, surfacePicks } from "../surface";
import { OPS } from "./shared";

// Primitives, work geometry (plane / axis / point), move body and sketch creation.

export class PrimitiveCommand extends FeatureCommand<PrimitiveFeature> {
  readonly id: string;
  private planePick!: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: PrimitiveFeature | null, kind: PrimitiveFeature["type"] = existing?.type ?? "box") {
    const pre = app.vp.selection[0] ? app.planeOf(app.vp.selection[0]) : null;
    super(app, existing, () => {
      const id = uid("pr");
      const M = (e: string) => app.store.addParam(app.store.doc, e, "mm", id);
      const plane = pre?.plane ?? ORIGIN_PLANES.XZ;
      const c = worldToPlane(plane, pre ? (app.vp.selection[0].point as Vec3) : [0, 0, 0]);
      const defaults: Record<string, [string, string, string]> = { box: ["40", "30", "20"], cylinder: ["30", "0", "40"], sphere: ["40", "0", "0"], torus: ["60", "12", "0"] };
      const [a, b, cc] = defaults[kind];
      return {
        id,
        type: kind,
        name: app.store.nextFeatureName(kind),
        plane,
        center: pre ? c : [0, 0],
        a: M(a),
        b: M(b),
        c: M(cc),
        op: app.hasBodies() ? "join" : "new",
      };
    });
    this.id = kind;
    this.handler = {
      cursor: "crosshair",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        if (!p) return;
        const pl = app.planeOf(p);
        if (!pl) return;
        const c = worldToPlane(pl.plane, p.point);
        this.update((f) => ((f.plane = pl.plane), (f.center = c)));
        this.planePick.setCount(1, pl.label);
      },
    };
    app.showPlanePicker = true;
    app.updateRefs();
    app.vp.pickKinds = new Set(["face", "plane"]);
    app.vp.pickFilter = (p) => p.kind === "plane" || !!app.planeOf(p);
    const f = this.feature;
    const labels: Record<string, string> = { box: "直方体", cylinder: "円柱", sphere: "球", torus: "トーラス" };
    this.openPanel(`${labels[kind]}${this.editing ? `: ${f.name}` : ""}`, kind);
    const p = this.panel;
    const s = p.section("配置");
    this.planePick = p.picker(s, "スケッチ平面", "plane", () => {});
    this.planePick.setActive(true);
    this.planePick.setCount(1, pre?.label ?? "XZ 平面");
    p.note(s, "平面または平らな面をクリックすると、その位置に配置されます");
    const d = p.section("寸法");
    if (kind === "box") {
      p.expr(d, "長さ", this.expr(f.a), "mm", (e) => this.setParam(this.feature.a, e), f.a);
      p.expr(d, "幅", this.expr(f.b), "mm", (e) => this.setParam(this.feature.b, e), f.b);
      p.expr(d, "高さ", this.expr(f.c), "mm", (e) => this.setParam(this.feature.c, e), f.c);
    } else if (kind === "cylinder") {
      p.expr(d, "直径", this.expr(f.a), "mm", (e) => this.setParam(this.feature.a, e), f.a);
      p.expr(d, "高さ", this.expr(f.c), "mm", (e) => this.setParam(this.feature.c, e), f.c);
    } else if (kind === "sphere") {
      p.expr(d, "直径", this.expr(f.a), "mm", (e) => this.setParam(this.feature.a, e), f.a);
    } else {
      p.expr(d, "中心円直径", this.expr(f.a), "mm", (e) => this.setParam(this.feature.a, e), f.a);
      p.expr(d, "断面直径", this.expr(f.b), "mm", (e) => this.setParam(this.feature.b, e), f.b);
    }
    const out = p.section("出力");
    p.toggles(out, "ブール演算", OPS, f.op, (v) => this.update((x) => (x.op = v as BoolOp)));
    app.status("配置する平面をクリック、または寸法を入力して OK");
  }
}

// ----------------------------------------------------------- work plane ---

export class WorkPlaneCommand extends FeatureCommand<WorkPlaneFeature> {
  readonly id = "workplane";
  private basePick!: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: WorkPlaneFeature | null) {
    const pre = app.vp.selection[0] ? app.planeOf(app.vp.selection[0]) : null;
    super(app, existing, () => {
      const id = uid("wp");
      const base = pre?.plane ?? ORIGIN_PLANES.XY;
      return {
        id,
        type: "workplane",
        name: app.store.nextFeatureName("workplane"),
        base,
        baseLabel: pre?.label ?? "XY 平面",
        offset: app.store.addParam(app.store.doc, "20", "mm", id),
      };
    });
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        const pl = p ? app.planeOf(p) : null;
        if (!pl || p?.key === this.featureId) return;
        this.update((f) => ((f.base = pl.plane), (f.baseLabel = pl.label)));
        this.basePick.setCount(1, pl.label);
      },
    };
    app.showPlanePicker = true;
    app.updateRefs();
    app.vp.pickKinds = new Set(["face", "plane"]);
    app.vp.pickFilter = (p) => p.key !== this.featureId && !!app.planeOf(p);
    const f = this.feature;
    this.openPanel(this.editing ? `作業平面: ${f.name}` : "作業平面 (平面からオフセット)", "workplane");
    const s = this.panel.section("入力");
    this.basePick = this.panel.picker(s, "基準平面", "plane", () => {});
    this.basePick.setActive(true);
    this.basePick.setCount(1, f.baseLabel);
    this.panel.expr(s, "オフセット", this.expr(f.offset), "mm", (e) => this.setParam(this.feature.offset, e), f.offset);
    app.status("基準にする平面または平らな面を選択");
  }
}

// ------------------------------------------------- work axis / work point ---

export class WorkAxisCommand extends FeatureCommand<WorkAxisFeature> {
  readonly id = "workaxis";
  private pick!: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: WorkAxisFeature | null) {
    super(app, existing, () => ({ id: uid("wa"), type: "workaxis", name: app.store.nextFeatureName("workaxis"), origin: [0, 0, 0], dir: [0, 0, 1], label: "Z 軸" }));
    const axisOfPick = (p: Pick): { origin: Vec3; dir: Vec3; label: string } | null => {
      const b = app.pickBodies[p.body];
      if (p.kind === "edge") {
        const e = b?.edges[p.index];
        if (!e) return null;
        if (e.axis) return { origin: e.axis.origin, dir: e.axis.dir, label: "円形エッジの軸" };
        if (e.type === "LINE") {
          const d: Vec3 = [e.b[0] - e.a[0], e.b[1] - e.a[1], e.b[2] - e.a[2]];
          const l = Math.hypot(...d) || 1;
          return { origin: e.a, dir: [d[0] / l, d[1] / l, d[2] / l], label: "直線エッジ" };
        }
        return null;
      }
      const f = p.kind === "face" ? b?.faces[p.index] : undefined;
      return f?.axis ? { origin: f.axis.origin, dir: f.axis.dir, label: "円筒面の軸" } : null;
    };
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        const a = p ? axisOfPick(p) : null;
        if (!a) return void toast("直線エッジ・円形エッジ・円筒面を選択してください", "info");
        this.update((f) => Object.assign(f, a));
        this.pick.setCount(1, a.label);
      },
    };
    app.vp.pickKinds = new Set(["face", "edge"]);
    app.vp.pickFilter = (p) => !!axisOfPick(p);
    const f = this.feature;
    this.openPanel(this.editing ? `作業軸: ${f.name}` : "作業軸", "workaxis");
    const s = this.panel.section("入力");
    this.panel.select(s, "原点の軸", [{ value: "", label: "— モデルから選択 —" }, { value: "X", label: "X 軸" }, { value: "Y", label: "Y 軸" }, { value: "Z", label: "Z 軸" }], "", (v) => {
      if (!v) return;
      const d: Vec3 = v === "X" ? [1, 0, 0] : v === "Y" ? [0, 1, 0] : [0, 0, 1];
      this.update((x) => ((x.origin = [0, 0, 0]), (x.dir = d), (x.label = `${v} 軸`)));
      this.pick.setCount(1, `${v} 軸`);
    });
    this.pick = this.panel.picker(s, "エッジ / 円筒面", "workaxis", () => {});
    this.pick.setActive(true);
    this.pick.setCount(1, f.label);
    this.panel.note(s, "作成した作業軸は、回転・コイルの軸に選べます (選択した位置で固定されます)。");
    app.status("作業軸にする直線エッジ・円形エッジ・円筒面を選択");
  }
}

export class WorkPointCommand extends FeatureCommand<WorkPointFeature> {
  readonly id = "workpoint";
  constructor(app: App, existing: WorkPointFeature | null) {
    super(app, existing, () => {
      const id = uid("wpt");
      const P = (e: string) => app.store.addParam(app.store.doc, e, "mm", id);
      return { id, type: "workpoint", name: app.store.nextFeatureName("workpoint"), x: P("0"), y: P("0"), z: P("0") };
    });
    const fields: ExprField[] = [];
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        const b = p ? app.pickBodies[p.body] : undefined;
        let pt: Vec3 | null = null;
        if (p?.kind === "edge") {
          const ed = b?.edges[p.index];
          pt = ed ? (ed.axis ? ed.axis.origin : ed.mid) : null;
        } else if (p?.kind === "face") pt = b?.faces[p.index]?.center ?? null;
        if (!pt) return;
        (["x", "y", "z"] as const).forEach((k, i) => {
          const v = formatNumber(pt![i], 4);
          this.setParam(this.feature[k], v);
          fields[i].set(v);
        });
      },
    };
    app.vp.pickKinds = new Set(["face", "edge"]);
    const f = this.feature;
    this.openPanel(this.editing ? `作業点: ${f.name}` : "作業点", "workpoint");
    const s = this.panel.section("位置");
    (["x", "y", "z"] as const).forEach((k) => fields.push(this.panel.expr(s, k.toUpperCase(), this.expr(f[k]), "mm", (e) => this.setParam(this.feature[k], e), f[k])));
    this.panel.note(s, "座標を入力するか、円形エッジ (中心)・エッジ (中点)・面 (中心) をクリックします。");
    app.status("作業点の座標を入力、またはモデルをクリック");
  }
}

// ----------------------------------------------------------------- move ---

export class MoveCommand extends FeatureCommand<MoveFeature> {
  readonly id = "move";
  private sp!: ReturnType<PropertyPanel["picker"]>;
  constructor(app: App, existing: MoveFeature | null) {
    super(app, existing, () => {
      const id = uid("mv");
      const M = (e: string, u: "mm" | "deg" = "mm") => app.store.addParam(app.store.doc, e, u, id);
      return { id, type: "move", name: app.store.nextFeatureName("move"), dx: M("0"), dy: M("0"), dz: M("0"), rx: M("0", "deg"), ry: M("0", "deg"), rz: M("0", "deg") };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `ボディを移動: ${f.name}` : "ボディを移動", "move");
    const tg = this.panel.section("対象");
    this.panel.checkbox(tg, "ソリッド ボディ (すべて)", f.solids !== false, (v) => this.update((x) => (x.solids = v ? undefined : false)));
    this.sp = this.panel.picker(tg, "サーフェス", "surfPatch", () => {}, () => (this.update((x) => delete x.surfaces), this.sync()));
    this.sp.setActive(true);
    this.panel.note(tg, "移動するサーフェスをビューでクリックします (もう一度クリックで解除)。");
    const t = this.panel.section("移動");
    const k = ["dx", "dy", "dz"] as const;
    ["X", "Y", "Z"].forEach((a, i) => this.panel.expr(t, `${a} 方向`, this.expr(f[k[i]]), "mm", (e) => this.setParam(this.feature[k[i]], e), f[k[i]]));
    const r = this.panel.section("回転 (原点まわり)");
    const rk = ["rx", "ry", "rz"] as const;
    ["X", "Y", "Z"].forEach((a, i) => this.panel.expr(r, `${a} 軸`, this.expr(f[rk[i]]), "deg", (e) => this.setParam(this.feature[rk[i]], e), f[rk[i]]));
    app.vp.pickKinds = new Set(["face"]);
    app.vp.pickFilter = (pk) => !!app.pickBodies[pk.body]?.surface;
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const id = pickedSurface(app, vp.pick(e));
        if (!id || id === this.featureId) return;
        this.update((x) => {
          const list = x.surfaces ?? [];
          const i = list.indexOf(id);
          if (i >= 0) list.splice(i, 1);
          else list.push(id);
          if (list.length) x.surfaces = list;
          else delete x.surfaces;
        });
        this.sync();
      },
    };
    this.sync();
  }
  private sync() {
    const ids = this.feature.surfaces ?? [];
    this.sp.setCount(ids.length, ids.length ? ids.map((id) => surfaceLabel(this.app, id)).join(", ") : "なし");
    this.app.vp.setSelection(surfacePicks(this.app, ids));
  }
  captureBefore() {
    return this.featureId;
  }
  override onRegen() {
    super.onRegen();
    this.sync();
  }
}

// ---------------------------------------------------------------- sketch ---

export class SketchCommand implements Command {
  readonly id = "sketch";
  handler: ToolHandler;
  constructor(private app: App) {
    app.showPlanePicker = true;
    app.updateRefs();
    app.vp.pickKinds = new Set(["face", "plane"]);
    app.vp.pickFilter = (p) => !!app.planeOf(p);
    app.vp.setSelection([]);
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        const pl = p ? app.planeOf(p) : null;
        if (!pl) return;
        app.finishCommand(this, false);
        app.createSketch(pl.plane, pl.label, pl.ref, pl.face);
      },
    };
    app.status("スケッチ平面 (原点平面、作業平面、またはモデルの平らな面) を選択");
  }
  ok() {}
  cancel() {
    this.app.showPlanePicker = false;
    this.app.updateRefs();
  }
}
