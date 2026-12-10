import type { App } from "../../app";
import { uid } from "../../core/document";
import { formatNumber } from "../../core/expr";
import type { ChamferFeature, FilletFeature, DraftFeature, WeldFeature, PushPullFeature, ShellFeature, Vec3 } from "../../core/types";
import { toast } from "../../ui/dom";
import { PropertyPanel } from "../../ui/panel";
import type { Pick } from "../../viewer/viewport";
import { FeatureCommand } from "../command";
import { dist3, facePicks, toggleFace } from "./shared";

// Edge / face (topology) features: fillet, chamfer, weld, shell, draft and push-pull.

abstract class TopoCommand<F extends FilletFeature | ChamferFeature | ShellFeature | WeldFeature> extends FeatureCommand<F> {
  protected pick!: ReturnType<PropertyPanel["picker"]>;
  protected abstract kind: "edge" | "face";

  protected setup() {
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        if (p) this.toggle(p);
      },
      onContextMenu: () => {
        this.app.finishCommand(this, true);
        return true;
      },
    };
    this.app.vp.pickKinds = new Set([this.kind]);
    this.app.vp.pickFilter = null;
    // seed with the current model selection
    const pre = this.app.vp.selection.filter((p) => p.kind === this.kind);
    if (pre.length && !this.editing) for (const p of pre) this.toggle(p);
    this.app.vp.setSelection([]);
    this.app.scheduleRegen(0);
  }

  captureBefore() {
    return this.featureId;
  }

  protected refs(): { mid?: Vec3; center?: Vec3 }[] {
    const f = this.feature as unknown as { edges?: { mid: Vec3 }[]; faces?: { center: Vec3 }[] };
    return (this.kind === "edge" ? f.edges : f.faces) ?? [];
  }

  private toggle(p: Pick) {
    if (this.kind === "edge") {
      const r = this.app.edgeRef(p);
      if (!r) return;
      this.update((f) => {
        const ff = f as unknown as FilletFeature;
        const k = ff.edges.findIndex((x) => dist3(x.mid, r.mid) < 1e-6);
        if (k >= 0) ff.edges.splice(k, 1);
        else ff.edges.push(r);
      });
    } else {
      const r = this.app.faceRef(p);
      if (!r) return;
      this.update((f) => {
        const ff = f as unknown as ShellFeature;
        const k = ff.faces.findIndex((x) => dist3(x.center, r.center) < 1e-6);
        if (k >= 0) ff.faces.splice(k, 1);
        else ff.faces.push(r);
      });
    }
    this.syncHighlight();
  }

  /** Highlight the referenced topology on the pick model. */
  protected syncHighlight() {
    const refs = this.refs();
    const sel: Pick[] = [];
    this.app.pickBodies.forEach((b, bi) => {
      if (this.kind === "edge")
        b.edges.forEach((e, ei) => {
          if (refs.some((r) => r.mid && dist3(r.mid, e.mid) < 1e-4)) sel.push({ kind: "edge", body: bi, index: ei, point: e.mid });
        });
      else
        b.faces.forEach((f, fi) => {
          if (refs.some((r) => r.center && dist3(r.center, f.center) < 1e-4)) sel.push({ kind: "face", body: bi, index: fi, point: f.center });
        });
    });
    this.app.vp.setSelection(sel);
    this.pick.setCount(refs.length);
  }

  override onRegen() {
    super.onRegen();
    this.syncHighlight();
  }
}

export class FilletCommand extends TopoCommand<FilletFeature> {
  readonly id = "fillet";
  protected kind = "edge" as const;
  constructor(app: App, existing: FilletFeature | null) {
    super(app, existing, () => {
      const id = uid("fl");
      return { id, type: "fillet", name: app.store.nextFeatureName("fillet"), edges: [], radius: app.store.addParam(app.store.doc, "2", "mm", id) };
    });
    this.openPanel(this.editing ? `フィレット: ${this.feature.name}` : "フィレット", "fillet", true);
    const sec = this.panel.section("エッジ");
    this.pick = this.panel.picker(sec, "エッジ", "fillet", () => {}, () => this.update((f) => (f.edges = [])));
    this.pick.setActive(true);
    const r = this.panel.expr(sec, "半径", this.expr(this.feature.radius), "mm", (e) => this.setParam(this.feature.radius, e), this.feature.radius);
    setTimeout(() => r.input.focus(), 50);
    this.panel.note(sec, "クリックでエッジを追加/除外します (Shift 不要)");
    this.setup();
    app.status("フィレットするエッジを選択");
  }
}

export class ChamferCommand extends TopoCommand<ChamferFeature> {
  readonly id = "chamfer";
  protected kind = "edge" as const;
  constructor(app: App, existing: ChamferFeature | null) {
    super(app, existing, () => {
      const id = uid("ch");
      return { id, type: "chamfer", name: app.store.nextFeatureName("chamfer"), edges: [], distance: app.store.addParam(app.store.doc, "1", "mm", id) };
    });
    this.openPanel(this.editing ? `面取り: ${this.feature.name}` : "面取り", "chamfer", true);
    const sec = this.panel.section("エッジ");
    this.pick = this.panel.picker(sec, "エッジ", "chamfer", () => {}, () => this.update((f) => (f.edges = [])));
    this.pick.setActive(true);
    const d = this.panel.expr(sec, "距離", this.expr(this.feature.distance), "mm", (e) => this.setParam(this.feature.distance, e), this.feature.distance);
    setTimeout(() => d.input.focus(), 50);
    this.setup();
    app.status("面取りするエッジを選択");
  }
}

export class WeldCommand extends TopoCommand<WeldFeature> {
  readonly id = "weld";
  protected kind = "edge" as const;
  constructor(app: App, existing: WeldFeature | null) {
    super(app, existing, () => {
      const id = uid("wd");
      return { id, type: "weld", name: app.store.nextFeatureName("weld"), edges: [], size: app.store.addParam(app.store.doc, "4", "mm", id) };
    });
    this.openPanel(this.editing ? `溶接: ${this.feature.name}` : "溶接 (隅肉)", "weld", true);
    const sec = this.panel.section("エッジ");
    this.pick = this.panel.picker(sec, "エッジ", "weld", () => {}, () => this.update((f) => (f.edges = [])));
    this.pick.setActive(true);
    this.panel.expr(sec, "脚長", this.expr(this.feature.size), "mm", (e) => this.setParam(this.feature.size, e), this.feature.size);
    this.panel.note(sec, "部材が接する直線エッジ (T 継手・角継手の根元) か、ボディの入隅エッジを選択します。断面が直角三角形の隅肉溶接ビードを別ボディとして作成します (質量・図面に反映)。");
    this.setup();
    app.status("溶接するエッジを選択");
  }
}

export class ShellCommand extends TopoCommand<ShellFeature> {
  readonly id = "shell";
  protected kind = "face" as const;
  constructor(app: App, existing: ShellFeature | null) {
    super(app, existing, () => {
      const id = uid("sh");
      return { id, type: "shell", name: app.store.nextFeatureName("shell"), faces: [], thickness: app.store.addParam(app.store.doc, "2", "mm", id) };
    });
    this.openPanel(this.editing ? `シェル: ${this.feature.name}` : "シェル", "shell");
    const sec = this.panel.section("入力");
    this.pick = this.panel.picker(sec, "除去する面", "shell", () => {}, () => this.update((f) => (f.faces = [])));
    this.pick.setActive(true);
    this.panel.toggles(
      sec,
      "方向",
      [
        { value: "inside", icon: "shell", title: "内側" },
        { value: "outside", icon: "box", title: "外側" },
      ],
      this.feature.outside ? "outside" : "inside",
      (v) => this.update((f) => (f.outside = v === "outside")),
    );
    this.panel.expr(sec, "厚さ", this.expr(this.feature.thickness), "mm", (e) => this.setParam(this.feature.thickness, e), this.feature.thickness);
    this.setup();
    app.status("除去する (開口する) 面を選択");
  }
}

// ------------------------------------------------------------ press/pull ---

export class PushPullCommand extends FeatureCommand<PushPullFeature> {
  readonly id = "pushpull";
  private pick: ReturnType<PropertyPanel["picker"]>;
  private dist: ReturnType<PropertyPanel["expr"]>;
  private drag: { y: number; start: number } | null = null;

  constructor(app: App, existing: PushPullFeature | null) {
    super(app, existing, () => {
      const id = uid("pp");
      return { id, type: "pushpull", name: app.store.nextFeatureName("pushpull"), face: null, distance: app.store.addParam(app.store.doc, "5", "mm", id) };
    });
    this.openPanel(this.editing ? `プレス/プル: ${this.feature.name}` : "プレス/プル", "pushpull", true);
    const sec = this.panel.section("面");
    this.pick = this.panel.picker(sec, "面", "pushpull", () => {});
    this.pick.setActive(true);
    this.pick.setCount(this.feature.face ? 1 : 0, this.feature.face ? "平面" : "平面を選択");
    this.dist = this.panel.expr(sec, "距離", this.expr(this.feature.distance), "mm", (e) => this.setParam(this.feature.distance, e), this.feature.distance);
    this.panel.note(sec, "正の値で押し出し (追加)、負の値で押し込み (除去)。面を選んだ後、ビュー上で上下にドラッグしても変更できます。");
    app.vp.pickKinds = new Set(["face"]);
    app.vp.pickFilter = (p) => app.pickBodies[p.body]?.faces[p.index]?.type === "PLANE";
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => {
        if (this.drag) {
          const v = this.drag.start + (this.drag.y - e.clientY) * vp.pixelSize * (e.shiftKey ? 0.1 : 1);
          const t = formatNumber(Math.round(v * 10) / 10, 2);
          this.dist.set(t);
          this.setParam(this.feature.distance, t);
          return;
        }
        vp.setHover(vp.pick(e));
      },
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        if (p && !this.sameFace(p)) {
          const r = app.faceRef(p);
          if (!r) return;
          this.update((f) => (f.face = r));
          this.pick.setCount(1, "平面");
          vp.setSelection([p]);
        }
        if (this.feature.face) this.drag = { y: e.clientY, start: Number(app.values().get(this.feature.distance) ?? 0) };
      },
      onPointerUp: () => (this.drag = null),
    };
    app.status("押し出す/押し込む平面をクリック (選択後ドラッグで距離を変更)");
  }

  private sameFace(p: Pick): boolean {
    const f = this.app.pickBodies[p.body]?.faces[p.index];
    return !!f && !!this.feature.face && dist3(f.center, this.feature.face.center) < 1e-6;
  }

  captureBefore() {
    return this.featureId;
  }
}

// -------------------------------------------------------------- thread ---

export class DraftCommand extends FeatureCommand<DraftFeature> {
  readonly id = "draft";
  private mode: "faces" | "neutral" = "faces";
  private fp: ReturnType<PropertyPanel["picker"]>;
  private np: ReturnType<PropertyPanel["picker"]>;

  constructor(app: App, existing: DraftFeature | null) {
    super(app, existing, () => {
      const id = uid("df");
      return { id, type: "draft", name: app.store.nextFeatureName("draft"), faces: [], neutral: null, angle: app.store.addParam(app.store.doc, "3", "deg", id), flip: false };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `勾配: ${f.name}` : "勾配 (ドラフト)", "draft");
    const p = this.panel;
    const sec = p.section("面");
    this.fp = p.picker(sec, "勾配をつける面", "draft", () => this.setMode("faces"), () => (this.update((x) => (x.faces = [])), this.sync()));
    this.np = p.picker(sec, "固定面 (中立面)", "fix", () => this.setMode("neutral"), () => (this.update((x) => (x.neutral = null)), this.sync()));
    p.note(sec, "固定面の位置で形状が保たれ、型抜き方向 (固定面の法線) に向かって面が傾きます。");
    const sh = p.section("勾配");
    p.expr(sh, "角度", this.expr(f.angle), "deg", (e) => this.setParam(this.feature.angle, e), f.angle);
    p.checkbox(sh, "型抜き方向を反転", f.flip, (v) => this.update((x) => (x.flip = v)));
    app.vp.pickKinds = new Set(["face"]);
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const pk = vp.pick(e);
        const r = pk && app.faceRef(pk);
        if (!r) return;
        if (this.mode === "neutral") {
          if (app.pickBodies[pk!.body]?.faces[pk!.index]?.type !== "PLANE") return void toast("固定面には平面を選択してください", "warn");
          this.update((x) => (x.neutral = r));
          this.setMode("faces");
        } else this.update((x) => toggleFace(x.faces, r));
        this.sync();
      },
    };
    this.setMode(f.faces.length && !f.neutral ? "neutral" : "faces");
  }
  private setMode(m: "faces" | "neutral") {
    this.mode = m;
    this.fp.setActive(m === "faces");
    this.np.setActive(m === "neutral");
    this.app.status(m === "faces" ? "勾配をつける面をクリック" : "固定する平面 (型の合わせ面・底面など) をクリック");
    this.sync();
  }
  private sync() {
    const f = this.feature;
    this.fp.setCount(f.faces.length, f.faces.length ? `${f.faces.length} 面` : "面を選択");
    this.np.setCount(f.neutral ? 1 : 0, f.neutral ? "平面" : "平面を選択");
    this.app.vp.setSelection(facePicks(this.app, this.mode === "faces" ? f.faces : f.neutral ? [f.neutral] : []));
  }
  captureBefore() {
    return this.featureId;
  }
  override onRegen() {
    super.onRegen();
    this.sync();
  }
}
