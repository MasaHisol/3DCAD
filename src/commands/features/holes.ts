import type { App } from "../../app";
import { featureSketchRefs, uid } from "../../core/document";
import { formatNumber } from "../../core/expr";
import { holeCenterPoints, worldToPlane } from "../../core/resolve";
import { clearanceHole, counterbore, countersink, FAMILY_LABEL, FIT_LABEL, tapDrill, threadByName, threadsOf, type Fit, type ThreadFamily } from "../../core/threads";
import type { HoleFeature, ThreadFeature, SketchFeature } from "../../core/types";
import { h, toast } from "../../ui/dom";
import { PropertyPanel } from "../../ui/panel";
import type { Pick } from "../../viewer/viewport";
import { FeatureCommand } from "../command";
import { worldToPlaneDist } from "./shared";

// Holes and threads.

export class ThreadCommand extends FeatureCommand<ThreadFeature> {
  readonly id = "thread";
  private pick: ReturnType<PropertyPanel["picker"]>;

  constructor(app: App, existing: ThreadFeature | null) {
    super(app, existing, () => {
      const id = uid("th");
      const P = (e: string) => app.store.addParam(app.store.doc, e, "mm", id);
      return { id, type: "thread", name: app.store.nextFeatureName("thread"), face: null, size: "", length: P("10"), full: true, offset: P("0"), flip: false };
    });
    const f = this.feature;
    this.openPanel(this.editing ? `ねじ: ${f.name}` : "ねじ", "thread");
    const p = this.panel;
    const sec = p.section("配置");
    this.pick = p.picker(sec, "面", "thread", () => {});
    this.pick.setActive(true);
    this.pick.setCount(f.face ? 1 : 0, f.face ? "円筒面" : "円筒面を選択");
    p.checkbox(sec, "方向を反転", f.flip, (v) => this.update((x) => (x.flip = v)));
    const spec = p.section("仕様");
    const cur = threadByName(f.size);
    const fam = p.select(
      spec,
      "規格",
      (Object.keys(FAMILY_LABEL) as ThreadFamily[]).map((k) => ({ value: k, label: FAMILY_LABEL[k] })),
      cur?.family ?? "M",
      () => fillSizes(),
    );
    const size = p.select(spec, "呼び", [], f.size, (v) => this.update((x) => (x.size = v)));
    const fillSizes = () => {
      size.innerHTML = "";
      size.appendChild(h("option", { value: "" }, "自動 (面の直径から)"));
      for (const t of threadsOf(fam.value as ThreadFamily)) size.appendChild(h("option", { value: t.name, selected: t.name === this.feature.size }, `${t.name}  (P${formatNumber(t.pitch, 3)})`));
      if (!threadsOf(fam.value as ThreadFamily).some((t) => t.name === this.feature.size)) {
        size.value = "";
        if (this.feature.size) this.update((x) => (x.size = ""));
      }
    };
    fillSizes();
    const len = p.section("長さ");
    const lenF = p.expr(len, "長さ", this.expr(f.length), "mm", (e) => this.setParam(this.feature.length, e), f.length);
    lenF.el.style.display = f.full ? "none" : "";
    p.checkbox(len, "全長", f.full, (v) => {
      this.update((x) => (x.full = v));
      lenF.el.style.display = v ? "none" : "";
    });
    p.expr(len, "オフセット", this.expr(f.offset), "mm", (e) => this.setParam(this.feature.offset, e), f.offset);
    p.note(len, "ねじは外観表示 (コスメティック) です。図面では JIS B 0002 の略画法 (谷径の細線・3/4 円) で描かれ、穴注記に呼びが入ります。");
    app.vp.pickKinds = new Set(["face"]);
    app.vp.pickFilter = (pk) => app.pickBodies[pk.body]?.faces[pk.index]?.type === "CYLINDRE";
    this.handler = {
      cursor: "pointer",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const pk = vp.pick(e);
        if (!pk) return;
        const r = app.faceRef(pk);
        if (!r) return;
        this.update((x) => (x.face = r));
        this.pick.setCount(1, "円筒面");
        vp.setSelection([pk]);
      },
    };
    app.status("ねじを付ける円筒面 (軸・穴) をクリック");
  }

  captureBefore() {
    return this.featureId;
  }
}

// ------------------------------------------------------ shape editing ---

export class HoleCommand extends FeatureCommand<HoleFeature> {
  readonly id = "hole";
  private placement!: ReturnType<PropertyPanel["picker"]>;
  private ownSketch = false;

  constructor(app: App, existing: HoleFeature | null) {
    // use a selected / single unconsumed sketch with points, otherwise click faces
    const doc = app.store.doc;
    const consumed = new Set(doc.features.flatMap(featureSketchRefs));
    const withPts = doc.features.filter((f): f is SketchFeature => f.type === "sketch" && !consumed.has(f.id) && holeCenterPoints(f).length > 0);
    const pre = [...app.browserSelection].find((id) => withPts.some((s) => s.id === id)) ?? (withPts.length === 1 ? withPts[0].id : "");
    super(app, existing, () => {
      const id = uid("ho");
      const P = (e: string, u: "mm" | "deg" = "mm") => app.store.addParam(app.store.doc, e, u, id);
      return {
        id,
        type: "hole",
        name: app.store.nextFeatureName("hole"),
        sketch: pre,
        points: [],
        holeType: "simple",
        diameter: P("6"),
        depth: P("10"),
        through: true,
        cbDiameter: P("11"),
        cbDepth: P("6.5"),
        csDiameter: P("12"),
        csAngle: P("90", "deg"),
        flip: false,
      };
    });
    this.handler = {
      cursor: "crosshair",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e, new Set(["face"]))),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e, new Set(["face"]));
        if (p) this.placeOnFace(p);
      },
    };
    app.vp.pickKinds = new Set(["face"]);
    this.buildPanel();
    app.status(this.feature.sketch ? "スケッチの点に穴を配置しました — 面をクリックすると点を追加できます" : "穴を配置する平面をクリック");
  }

  captureBefore() {
    return this.featureId;
  }

  private placeOnFace(p: Pick) {
    const pl = this.app.planeOf(p);
    if (!pl) {
      toast("穴は平面上に配置してください", "warn");
      return;
    }
    const f = this.feature;
    const sk = f.sketch ? this.app.store.feature<SketchFeature>(f.sketch) : undefined;
    if (sk && !this.ownSketch) {
      toast("スケッチの点から穴を作成中です。面に配置する場合は新しい穴コマンドを使用してください", "info");
      return;
    }
    if (sk) {
      const n = sk.plane.normal, m = pl.plane.normal;
      const coplanar = Math.abs(n[0] * m[0] + n[1] * m[1] + n[2] * m[2]) > 0.9999 && Math.abs(worldToPlaneDist(sk.plane, pl.plane.origin)) < 1e-4;
      if (!coplanar) {
        toast("同じ平面上に配置してください", "warn");
        return;
      }
      const uv = worldToPlane(sk.plane, p.point);
      this.app.store.patch((doc) => {
        const s = doc.features.find((x) => x.id === sk.id) as SketchFeature;
        s.entities.push({ id: uid("p"), type: "point", x: uv[0], y: uv[1] });
      }, "preview");
    } else {
      const skId = uid("sk");
      const origin = worldToPlane(pl.plane, [0, 0, 0]);
      const uv = worldToPlane(pl.plane, p.point);
      this.ownSketch = true;
      this.app.store.patch((doc) => {
        const idx = doc.features.findIndex((x) => x.id === this.featureId);
        doc.features.splice(idx, 0, {
          id: skId,
          type: "sketch",
          name: this.app.store.nextFeatureName("sketch"),
          plane: pl.plane,
          planeLabel: pl.label,
          ...(pl.face ? { faceRef: pl.face } : {}),
          entities: [
            { id: "origin", type: "point", x: origin[0], y: origin[1], fixed: true, ref: true },
            { id: uid("p"), type: "point", x: uv[0], y: uv[1] },
          ],
          constraints: [],
          dimensions: [],
        });
        doc.endOfPart++;
        (doc.features.find((x) => x.id === this.featureId) as HoleFeature).sketch = skId;
      }, "preview");
    }
    this.refreshCount();
  }

  private refreshCount() {
    const sk = this.app.store.feature<SketchFeature>(this.feature.sketch);
    const n = sk ? holeCenterPoints(sk).length : 0;
    this.placement.setCount(n, n ? `${n} 個の中心` : "面をクリック");
  }

  private buildPanel() {
    const f = this.feature;
    this.openPanel(this.editing ? `穴: ${f.name}` : "穴", "hole");
    const p = this.panel;
    const pos = p.section("配置");
    this.placement = p.picker(pos, "位置", "point", () => {});
    this.placement.setActive(true);
    this.refreshCount();
    p.note(pos, "平面をクリックして穴の中心を追加。位置はスケッチを編集して寸法で調整できます。");
    const typ = p.section("タイプ");
    const update = () => {
      cb1.el.style.display = cb2.el.style.display = this.feature.holeType === "counterbore" ? "" : "none";
      cs1.el.style.display = cs2.el.style.display = this.feature.holeType === "countersink" ? "" : "none";
      depth.el.style.display = this.feature.through ? "none" : "";
    };
    p.toggles(
      typ,
      "シート",
      [
        { value: "simple", icon: "hole", title: "なし (単純穴)" },
        { value: "counterbore", icon: "cylinder", title: "座ぐり" },
        { value: "countersink", icon: "chamfer", title: "皿穴" },
      ],
      f.holeType,
      (v) => {
        this.update((x) => (x.holeType = v as HoleFeature["holeType"]));
        update();
      },
    );
    // standard holes (Inventor: drilled / clearance / tapped)
    if (!f.threadLength) this.update((x) => (x.threadLength = this.app.store.addParam(this.app.store.doc, "10", "mm", x.id)));
    const stdSec = p.section("規格");
    const kind = p.select(
      stdSec,
      "穴の種類",
      [
        { value: "custom", label: "単純穴 (直径指定)" },
        { value: "clearance", label: "キリ穴 (ボルト用, ISO 273)" },
        { value: "tapped", label: "ねじ穴 (タップ)" },
      ],
      f.standard ?? "custom",
      (v) => {
        this.update((x) => (x.standard = v as HoleFeature["standard"]));
        if (v !== "custom" && !this.feature.size) this.update((x) => (x.size = "M6"));
        stdUpdate();
        applyStd();
      },
    );
    const famSel = p.select(
      stdSec,
      "規格",
      (Object.keys(FAMILY_LABEL) as ThreadFamily[]).map((k) => ({ value: k, label: FAMILY_LABEL[k] })),
      threadByName(f.size ?? "")?.family ?? "M",
      () => {
        fillSizes();
        applyStd();
      },
    );
    const sizeSel = p.select(stdSec, "呼び", [], f.size ?? "M6", (v) => {
      this.update((x) => (x.size = v));
      applyStd();
    });
    const fillSizes = () => {
      sizeSel.innerHTML = "";
      const list = threadsOf(famSel.value as ThreadFamily);
      for (const t of list) sizeSel.appendChild(h("option", { value: t.name, selected: t.name === this.feature.size }, t.name));
      if (!list.some((t) => t.name === this.feature.size)) {
        sizeSel.value = list[0].name;
        if ((this.feature.standard ?? "custom") !== "custom") this.update((x) => (x.size = list[0].name));
      }
    };
    const fitSel = p.select(
      stdSec,
      "はめあい",
      (Object.keys(FIT_LABEL) as Fit[]).map((k) => ({ value: k, label: FIT_LABEL[k] })),
      f.fit ?? "normal",
      (v) => {
        this.update((x) => (x.fit = v as Fit));
        applyStd();
      },
    );
    const thrLen = p.expr(stdSec, "ねじ深さ", this.expr(f.threadLength ?? "10"), "mm", (e) => this.setParam(this.feature.threadLength!, e), f.threadLength);
    const thrFull = p.checkbox(stdSec, "全長ねじ", f.threadFull !== false, (v) => {
      this.update((x) => (x.threadFull = v));
      stdUpdate();
    });
    const stdNote = p.note(stdSec, "");
    const row = (el: HTMLElement) => (el.closest(".field") as HTMLElement) ?? el;
    const stdUpdate = () => {
      const k = this.feature.standard ?? "custom";
      row(famSel).style.display = row(sizeSel).style.display = k === "custom" ? "none" : "";
      row(fitSel).style.display = k === "clearance" ? "" : "none";
      row(thrFull).style.display = k === "tapped" ? "" : "none";
      thrLen.el.style.display = k === "tapped" && this.feature.threadFull === false ? "" : "none";
      const t = threadByName(this.feature.size ?? "");
      stdNote.textContent =
        k === "tapped" && t ? `下穴径 φ${formatNumber(tapDrill(t), 2)} / ピッチ ${formatNumber(t.pitch, 3)}` : k === "clearance" && t ? `キリ穴径 φ${formatNumber(clearanceHole(t.d, this.feature.fit ?? "normal"), 2)}` : "";
      stdNote.style.display = stdNote.textContent ? "" : "none";
    };
    /** Drive diameter / counterbore from the standard tables. */
    const applyStd = () => {
      const x = this.feature;
      const t = threadByName(x.size ?? "");
      if (!t || (x.standard ?? "custom") === "custom") return stdUpdate();
      const dia = x.standard === "tapped" ? tapDrill(t) : clearanceHole(t.d, x.fit ?? "normal");
      const fx = (n: number) => formatNumber(n, 3);
      this.setParam(x.diameter, fx(dia));
      diaF.set(fx(dia));
      if (x.standard === "clearance") {
        const cb = counterbore(t.d);
        this.setParam(x.cbDiameter, fx(cb.dia));
        this.setParam(x.cbDepth, fx(cb.depth));
        cb1.set(fx(cb.dia));
        cb2.set(fx(cb.depth));
        this.setParam(x.csDiameter, fx(countersink(t.d)));
        cs1.set(fx(countersink(t.d)));
      }
      stdUpdate();
    };
    const dims = p.section("寸法");
    const diaF = p.expr(dims, "直径", this.expr(f.diameter), "mm", (e) => this.setParam(this.feature.diameter, e), f.diameter);
    const cb1 = p.expr(dims, "座ぐり径", this.expr(f.cbDiameter), "mm", (e) => this.setParam(this.feature.cbDiameter, e), f.cbDiameter);
    const cb2 = p.expr(dims, "座ぐり深さ", this.expr(f.cbDepth), "mm", (e) => this.setParam(this.feature.cbDepth, e), f.cbDepth);
    const cs1 = p.expr(dims, "皿径", this.expr(f.csDiameter), "mm", (e) => this.setParam(this.feature.csDiameter, e), f.csDiameter);
    const cs2 = p.expr(dims, "皿角度", this.expr(f.csAngle), "deg", (e) => this.setParam(this.feature.csAngle, e), f.csAngle);
    p.toggles(
      dims,
      "終端",
      [
        { value: "through", icon: "through", title: "貫通" },
        { value: "distance", icon: "distance", title: "距離" },
      ],
      f.through ? "through" : "distance",
      (v) => {
        this.update((x) => (x.through = v === "through"));
        update();
      },
    );
    const depth = p.expr(dims, "深さ", this.expr(f.depth), "mm", (e) => this.setParam(this.feature.depth, e), f.depth);
    p.checkbox(dims, "方向を反転", f.flip, (v) => this.update((x) => (x.flip = v)));
    update();
    fillSizes();
    stdUpdate();
    void kind;
  }
}
