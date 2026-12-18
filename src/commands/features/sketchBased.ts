import type { App } from "../../app";
import { featureSketchRefs, uid } from "../../core/document";
import { worldToPlane } from "../../core/resolve";
import type { BoolOp, ExtrudeFeature, LoftFeature, SweepFeature, RevolveFeature, SketchFeature, SkLine, Vec2, Vec3 } from "../../core/types";
import { h } from "../../ui/dom";
import { PropertyPanel } from "../../ui/panel";
import { pointMap } from "../../viewer/sketchRender";
import { FeatureCommand } from "../command";
import { OPS, ProfilePicker, profileSketches, regionSample, segDist } from "./shared";

// Sketch-based features: extrude, revolve, loft and sweep.

export class ExtrudeCommand extends FeatureCommand<ExtrudeFeature> {
  readonly id = "extrude";
  private picker: ProfilePicker;
  private profPick!: ReturnType<PropertyPanel["picker"]>;

  constructor(app: App, existing: ExtrudeFeature | null) {
    const sketches = profileSketches(app);
    const preSel = [...app.browserSelection].find((id) => sketches.some((s) => s.id === id));
    const auto = preSel ?? (sketches.length === 1 ? sketches[0].id : "");
    super(app, existing, () => {
      const id = uid("ex");
      const st = auto ? app.sketchState(auto) : undefined;
      const prof = st ? (st.regions.length === 1 ? [0] : st.regions.map((r, i) => (r.island ? -1 : i)).filter((i) => i >= 0)) : [];
      const hasBodies = app.hasBodies();
      return {
        id,
        type: "extrude",
        name: app.store.nextFeatureName("extrude"),
        sketch: auto,
        profiles: prof,
        profilePts: st ? prof.map((i) => regionSample(st.regions[i])) : [],
        op: hasBodies ? "join" : "new",
        extent: "distance",
        distance: app.store.addParam(app.store.doc, "10", "mm", id),
        flip: false,
      };
    });
    this.picker = new ProfilePicker(
      app,
      () => this.feature.sketch,
      () => profileSketches(app, this.feature.sketch),
      (sk, i, sample) => this.toggleProfile(sk, i, sample),
    );
    this.picker.selected = this.feature.profiles;
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e) => this.picker.move(e),
      onPointerDown: (e) => {
        if (e.button === 0) this.picker.click(e);
      },
      onContextMenu: () => {
        this.app.finishCommand(this, true);
        return true;
      },
    };
    this.buildPanel();
    this.picker.draw();
    app.status(this.feature.profiles.length ? "プロファイルが選択されました — 距離を入力して OK" : "押し出すプロファイル (スケッチ領域) をクリックして選択");
  }

  private toggleProfile(sk: string, i: number, sample: Vec2) {
    this.update((f) => {
      if (f.sketch !== sk) {
        f.sketch = sk;
        f.profiles = [];
        f.profilePts = [];
      }
      const k = f.profiles.indexOf(i);
      const pts = f.profilePts ?? [];
      if (k >= 0) {
        f.profiles.splice(k, 1);
        pts.splice(k, 1);
      } else {
        f.profiles.push(i);
        pts.push(sample);
      }
      f.profilePts = pts;
    });
    this.picker.selected = this.feature.profiles;
    this.picker.draw();
    this.refreshCount();
  }

  private refreshCount() {
    this.profPick.setCount(this.feature.profiles.length, this.feature.profiles.length ? `${this.feature.profiles.length} 個のプロファイル` : "選択してください");
  }

  private buildPanel() {
    const f = this.feature;
    this.openPanel(this.editing ? `押し出し: ${f.name}` : "押し出し", "extrude", true);
    const p = this.panel;
    const inp = p.section("入力ジオメトリ");
    this.profPick = p.picker(inp, "プロファイル", "sketch", () => {
      this.picker.active = true;
      this.profPick.setActive(true);
    }, () => {
      this.update((x) => ((x.profiles = []), (x.profilePts = [])));
      this.picker.selected = [];
      this.picker.draw();
      this.refreshCount();
    });
    this.profPick.setActive(true);
    this.refreshCount();
    const beh = p.section("動作");
    p.toggles(
      beh,
      "範囲",
      [
        { value: "distance", icon: "distance", title: "距離" },
        { value: "through", icon: "through", title: "貫通 (すべて)" },
      ],
      f.extent === "through" ? "through" : "distance",
      (v) => {
        this.update((x) => (x.extent = v === "through" ? (x.extent === "symmetric" ? "symmetric" : "through") : x.extent === "through" ? "distance" : x.extent));
        dist.el.style.display = v === "through" ? "none" : "";
      },
    );
    let dirTouched = this.editing;
    const dirToggle = p.toggles(
      beh,
      "方向",
      [
        { value: "default", icon: "dirDefault", title: "既定の方向" },
        { value: "flip", icon: "dirFlip", title: "反転" },
        { value: "sym", icon: "dirSym", title: "対称" },
      ],
      f.extent === "symmetric" ? "sym" : f.flip ? "flip" : "default",
      (v) => {
        dirTouched = true;
        this.update((x) => {
          x.flip = v === "flip";
          if (v === "sym") x.extent = "symmetric";
          else if (x.extent === "symmetric") x.extent = "distance";
        });
      },
    );
    const dist = p.expr(beh, "距離 A", this.expr(f.distance), "mm", (e) => this.setParam(this.feature.distance, e), f.distance);
    if (f.extent === "through") dist.el.style.display = "none";
    setTimeout(() => dist.input.focus(), 50);
    const out = p.section("出力");
    p.toggles(out, "ブール演算", OPS, f.op, (v) => {
      this.update((x) => (x.op = v as BoolOp));
      // sketches on model faces: cut into the material, add away from it (Inventor behaviour)
      const sk = this.app.store.feature<SketchFeature>(this.feature.sketch);
      if (!dirTouched && sk?.planeLabel === "面" && this.feature.extent !== "symmetric") {
        const flip = v === "cut" || v === "intersect";
        this.update((x) => (x.flip = flip));
        dirToggle.set(flip ? "flip" : "default");
      }
    });
  }

  override cancel() {
    super.cancel();
  }
}

// ---------------------------------------------------------- sheet metal ---

export class RevolveCommand extends FeatureCommand<RevolveFeature> {
  readonly id = "revolve";
  private picker: ProfilePicker;
  private mode: "profile" | "axis" = "profile";
  private profPick!: ReturnType<PropertyPanel["picker"]>;
  private axisPick!: ReturnType<PropertyPanel["picker"]>;

  constructor(app: App, existing: RevolveFeature | null) {
    const sketches = profileSketches(app);
    const preSel = [...app.browserSelection].find((id) => sketches.some((s) => s.id === id));
    const auto = preSel ?? (sketches.length === 1 ? sketches[0].id : "");
    super(app, existing, () => {
      const id = uid("rv");
      const st = auto ? app.sketchState(auto) : undefined;
      const sk = auto ? app.store.feature<SketchFeature>(auto) : undefined;
      const prof = st ? (st.regions.length === 1 ? [0] : st.regions.map((r, i) => (r.island ? -1 : i)).filter((i) => i >= 0)) : [];
      // a single construction line is taken as the axis (Inventor centerline)
      const cl = sk?.entities.filter((e) => e.type === "line" && e.construction) ?? [];
      return {
        id,
        type: "revolve",
        name: app.store.nextFeatureName("revolve"),
        sketch: auto,
        profiles: prof,
        profilePts: st ? prof.map((i) => regionSample(st.regions[i])) : [],
        axis: cl.length === 1 ? cl[0].id : "",
        op: app.hasBodies() ? "join" : "new",
        extent: "full",
        angle: app.store.addParam(app.store.doc, "360", "deg", id),
        flip: false,
      };
    });
    this.picker = new ProfilePicker(
      app,
      () => this.feature.sketch,
      () => profileSketches(app, this.feature.sketch),
      (sk, i, sample) => {
        this.update((f) => {
          if (f.sketch !== sk) (f.sketch = sk), (f.profiles = []), (f.profilePts = []);
          const k = f.profiles.indexOf(i);
          const pts = f.profilePts ?? [];
          if (k >= 0) f.profiles.splice(k, 1), pts.splice(k, 1);
          else f.profiles.push(i), pts.push(sample);
          f.profilePts = pts;
        });
        this.picker.selected = this.feature.profiles;
        this.picker.draw();
        this.refresh();
        if (!this.feature.axis && this.feature.profiles.length) this.setMode("axis");
      },
    );
    this.picker.selected = this.feature.profiles;
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e) => (this.mode === "profile" ? this.picker.move(e) : undefined),
      onPointerDown: (e) => {
        if (e.button !== 0) return;
        if (this.mode === "profile") this.picker.click(e);
        else this.pickAxis(e);
      },
    };
    this.buildPanel();
    this.picker.draw();
    this.setMode(this.feature.profiles.length ? (this.feature.axis ? "profile" : "axis") : "profile");
  }

  private setMode(m: "profile" | "axis") {
    this.mode = m;
    this.picker.active = m === "profile";
    this.profPick.setActive(m === "profile");
    this.axisPick.setActive(m === "axis");
    this.app.status(m === "profile" ? "回転するプロファイルを選択" : "回転軸にするスケッチ線分をクリック");
  }

  private pickAxis(e: PointerEvent) {
    const sk = this.app.store.feature<SketchFeature>(this.feature.sketch);
    if (!sk) return;
    const w = this.app.vp.rayPlane(e, sk.plane);
    if (!w) return;
    const uv = worldToPlane(sk.plane, w.toArray() as Vec3);
    const pts = pointMap(sk);
    let best: string | null = null, bd = this.app.vp.pixelSize * 10;
    for (const l of sk.entities) {
      if (l.type !== "line") continue;
      const a = pts.get((l as SkLine).p1)!, b = pts.get((l as SkLine).p2)!;
      const d = segDist(uv, [a.x, a.y], [b.x, b.y]);
      if (d < bd) (bd = d), (best = l.id);
    }
    if (best) {
      this.update((f) => (f.axis = best!));
      this.refresh();
      this.setMode("profile");
    }
  }

  private refresh() {
    const f = this.feature;
    this.profPick.setCount(f.profiles.length, f.profiles.length ? `${f.profiles.length} 個のプロファイル` : "選択してください");
    this.axisPick.setCount(f.axis ? 1 : 0, f.axis === "X" ? "スケッチ X 軸" : f.axis === "Y" ? "スケッチ Y 軸" : f.axis ? "線分" : "選択してください");
  }

  private buildPanel() {
    const f = this.feature;
    this.openPanel(this.editing ? `回転: ${f.name}` : "回転", "revolve", true);
    const p = this.panel;
    const inp = p.section("入力ジオメトリ");
    this.profPick = p.picker(inp, "プロファイル", "sketch", () => this.setMode("profile"));
    this.axisPick = p.picker(inp, "軸", "workaxis", () => this.setMode("axis"));
    p.select(
      inp,
      "軸の指定",
      [
        { value: "", label: "スケッチの線分を選択" },
        { value: "X", label: "スケッチ X 軸" },
        { value: "Y", label: "スケッチ Y 軸" },
        ...this.app.store.doc.features.filter((x) => x.type === "workaxis").map((x) => ({ value: `wa:${x.id}`, label: x.name })),
      ],
      f.axis === "X" || f.axis === "Y" || f.axis.startsWith("wa:") ? f.axis : "",
      (v) => {
        if (v) this.update((x) => (x.axis = v));
        else this.setMode("axis");
        this.refresh();
      },
    );
    this.refresh();
    const beh = p.section("動作");
    p.toggles(
      beh,
      "範囲",
      [
        { value: "full", icon: "revolve", title: "全周" },
        { value: "angle", icon: "angle", title: "角度" },
      ],
      f.extent,
      (v) => {
        this.update((x) => (x.extent = v as "full" | "angle"));
        ang.el.style.display = v === "full" ? "none" : "";
      },
    );
    const ang = p.expr(beh, "角度", this.expr(f.angle), "deg", (e) => this.setParam(this.feature.angle, e), f.angle);
    if (f.extent === "full") ang.el.style.display = "none";
    p.toggles(
      beh,
      "方向",
      [
        { value: "default", icon: "dirDefault", title: "既定の方向" },
        { value: "flip", icon: "dirFlip", title: "反転" },
      ],
      f.flip ? "flip" : "default",
      (v) => this.update((x) => (x.flip = v === "flip")),
    );
    const out = p.section("出力");
    p.toggles(out, "ブール演算", OPS, f.op, (v) => this.update((x) => (x.op = v as BoolOp)));
  }
}

export class LoftCommand extends FeatureCommand<LoftFeature> {
  readonly id = "loft";
  private picker: ProfilePicker;
  private secPick!: ReturnType<PropertyPanel["picker"]>;
  private list!: HTMLElement;

  constructor(app: App, existing: LoftFeature | null) {
    const candidates = profileSketches(app);
    const pre = [...app.browserSelection].filter((id) => candidates.some((s) => s.id === id));
    super(app, existing, () => ({
      id: uid("lf"),
      type: "loft",
      name: app.store.nextFeatureName("loft"),
      sketches: pre,
      op: app.hasBodies() ? "join" : "new",
      ruled: false,
    }));
    this.picker = new ProfilePicker(
      app,
      () => "",
      () => profileSketches(app).concat(this.feature.sketches.map((id) => app.store.feature<SketchFeature>(id)!).filter(Boolean)),
      (sk) => this.toggle(sk),
    );
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e) => {
        this.picker.move(e);
        this.draw();
      },
      onPointerDown: (e) => {
        if (e.button === 0) this.picker.click(e);
      },
    };
    this.openPanel(this.editing ? `ロフト: ${this.feature.name}` : "ロフト", "loft");
    const p = this.panel;
    const sec = p.section("断面");
    this.secPick = p.picker(sec, "断面", "sketch", () => {}, () => this.update((f) => (f.sketches = [])));
    this.secPick.setActive(true);
    this.list = h("ol", { class: "pp-list" });
    sec.appendChild(this.list);
    p.note(sec, "断面のスケッチを順番にクリック (またはブラウザで選択) します。各スケッチの外側の輪郭が使われます。");
    const opt = p.section("オプション");
    p.checkbox(opt, "ルールド (直線で接続)", this.feature.ruled, (v) => this.update((f) => (f.ruled = v)));
    const out = p.section("出力");
    p.toggles(out, "ブール演算", OPS, this.feature.op, (v) => this.update((x) => (x.op = v as BoolOp)));
    this.refresh();
    app.status("ロフトの断面にするスケッチを順にクリック");
  }

  onBrowserSelect(id: string): boolean {
    if (this.app.store.feature(id)?.type === "sketch") this.toggle(id);
    return true;
  }

  private toggle(sk: string) {
    this.update((f) => {
      const k = f.sketches.indexOf(sk);
      if (k >= 0) f.sketches.splice(k, 1);
      else f.sketches.push(sk);
    });
    this.refresh();
  }

  private draw() {
    const hov = this.picker.hover;
    const ids = new Set([...this.feature.sketches, ...(hov ? [hov.sketch] : [])]);
    this.app.renderSketches(
      [...ids].map((id) => {
        const st = this.app.sketchState(id);
        const idx = st ? st.regions.findIndex((r) => !r.island) : -1;
        return { sketchId: id, selected: new Set(this.feature.sketches.includes(id) && idx >= 0 ? [idx] : []), hover: hov?.sketch === id ? hov.index : null };
      }),
    );
  }

  private refresh() {
    const names = this.feature.sketches.map((id) => this.app.store.feature(id)?.name ?? "?");
    this.secPick.setCount(names.length, names.length ? `${names.length} 断面` : "選択してください");
    this.list.innerHTML = "";
    names.forEach((n) => this.list.appendChild(h("li", {}, n)));
    this.draw();
  }
}

// --------------------------------------------------------------- sweep ---

export class SweepCommand extends FeatureCommand<SweepFeature> {
  readonly id = "sweep";
  private picker: ProfilePicker;
  private profPick!: ReturnType<PropertyPanel["picker"]>;

  constructor(app: App, existing: SweepFeature | null) {
    const sketches = profileSketches(app);
    const doc = app.store.doc;
    const consumed = new Set(doc.features.flatMap(featureSketchRefs));
    const openSketches = doc.features.filter(
      (f): f is SketchFeature => f.type === "sketch" && !consumed.has(f.id) && (app.sketchState(f.id)?.regions.length ?? 0) === 0 && f.entities.some((e) => (e.type === "line" || e.type === "arc") && !e.construction),
    );
    const auto = sketches.length === 1 ? sketches[0].id : "";
    super(app, existing, () => {
      const st = auto ? app.sketchState(auto) : undefined;
      const prof = st ? [st.regions.findIndex((r) => !r.island)].filter((i) => i >= 0) : [];
      return {
        id: uid("sw"),
        type: "sweep",
        name: app.store.nextFeatureName("sweep"),
        sketch: auto,
        profiles: prof,
        profilePts: st ? prof.map((i) => regionSample(st.regions[i])) : [],
        path: openSketches.length === 1 ? openSketches[0].id : "",
        op: app.hasBodies() ? "join" : "new",
      };
    });
    this.picker = new ProfilePicker(
      app,
      () => this.feature.sketch,
      () => profileSketches(app, this.feature.sketch),
      (sk, i, sample) => {
        this.update((f) => {
          if (f.sketch !== sk) (f.sketch = sk), (f.profiles = []), (f.profilePts = []);
          const k = f.profiles.indexOf(i);
          const pts = f.profilePts ?? [];
          if (k >= 0) f.profiles.splice(k, 1), pts.splice(k, 1);
          else f.profiles.push(i), pts.push(sample);
          f.profilePts = pts;
        });
        this.picker.selected = this.feature.profiles;
        this.picker.draw();
        this.profPick.setCount(this.feature.profiles.length);
      },
    );
    this.picker.selected = this.feature.profiles;
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e) => this.picker.move(e),
      onPointerDown: (e) => {
        if (e.button === 0) this.picker.click(e);
      },
    };
    this.openPanel(this.editing ? `スイープ: ${this.feature.name}` : "スイープ", "sweep");
    const p = this.panel;
    const inp = p.section("入力ジオメトリ");
    this.profPick = p.picker(inp, "プロファイル", "sketch", () => {});
    this.profPick.setActive(true);
    this.profPick.setCount(this.feature.profiles.length);
    const allSketches = doc.features.filter((f): f is SketchFeature => f.type === "sketch" && f.id !== this.featureId);
    p.select(
      inp,
      "パス",
      [{ value: "", label: "パスのスケッチを選択…" }, { value: "3d", label: "3D パス (座標を入力)" }, ...allSketches.map((s) => ({ value: s.id, label: s.name }))],
      this.feature.path,
      (v) => {
        this.update((f) => {
          f.path = v;
          if (v === "3d" && !f.bend) f.bend = app.store.addParam(app.store.doc, "0", "mm", f.id);
        });
        p3.style.display = v === "3d" ? "" : "none";
        addBend();
      },
    );
    const pts = h("textarea", { class: "field-input", rows: "5", "data-k": "path3d", placeholder: "0, 0, 0\n0, 0, 100\n50, 0, 150" }, this.feature.points3d ?? "0, 0, 0\n0, 0, 100\n100, 0, 100\n100, 80, 160") as HTMLTextAreaElement;
    if (!this.feature.points3d) this.update((f) => (f.points3d = pts.value));
    pts.addEventListener("change", () => this.update((f) => (f.points3d = pts.value)));
    const p3 = h("div", {}, h("label", { class: "field" }, h("span", { class: "field-label" }, "3D パスの点 (x, y, z)"), h("span", { class: "field-ctl" }, pts)));
    inp.appendChild(p3);
    const bendRow = h("div", {});
    p3.appendChild(bendRow);
    const addBend = () => {
      if (!this.feature.bend) return;
      bendRow.innerHTML = "";
      p.expr(bendRow, "曲げ半径", this.expr(this.feature.bend), "mm", (e) => this.setParam(this.feature.bend!, e), this.feature.bend);
    };
    addBend();
    if (this.feature.path !== "3d") p3.style.display = "none";
    p.note(inp, "パスは線分・円弧をつなげた 1 本の曲線です (別のスケッチに作成し、プロファイルと交差させます)。");
    const out = p.section("出力");
    p.toggles(out, "ブール演算", OPS, this.feature.op, (v) => this.update((x) => (x.op = v as BoolOp)));
    this.picker.draw();
    app.status("スイープするプロファイルを選択し、パスのスケッチを指定");
  }
}
