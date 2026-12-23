// Drive panel section "連動 (歯車・ねじ・カム)": coupled constraints follow the
// driven constraint's value through a gear ratio, rack, screw lead or cam.
import { formatNumber } from "../../core/expr";
import { evalWith, evaluateParams } from "../../core/params";
import type { PropertyPanel } from "../../ui/panel";
import type { AssemblyEnv } from "../env";
import type { AsmConstraint } from "../types";
import { COUPLING_LABELS, coupledDelta, type CamLaw, type Coupling, type CouplingKind } from "./couplings";

export interface CouplingControl {
  /** Set every coupled constraint for the driver value `v` (before solving). */
  apply(v: number): void;
  /** Put the coupled constraints back to their values when the panel opened. */
  restore(): void;
  list: Coupling[];
}

export function couplingSection(env: AssemblyEnv, panel: PropertyPanel, driver: AsmConstraint, driverStart: number): CouplingControl {
  const list: Coupling[] = [];
  const base = new Map<string, { expr: string; value: number }>();
  const values = () => evaluateParams(env.doc.params);
  const candidates = env.doc.constraints.filter((c) => c.id !== driver.id && !c.suppressed && c.type !== "axis" && c.type !== "rigid" && c.type !== "ball");
  const sec = panel.section("連動 (歯車・ねじ・カム)");
  const box = document.createElement("div");
  box.className = "motion-list";
  sec.appendChild(box);
  const add = document.createElement("button");
  add.className = "btn";
  add.dataset.k = "motion-add-coupling";
  add.textContent = "＋ 連動する拘束";
  sec.appendChild(add);
  panel.note(sec, driver.type === "angle" ? "駆動拘束 (角度) の変化量に合わせて、選んだ拘束の値を変えます。歯車は回転 (角度拘束)、ラック・ねじ・カムは直線 (オフセット拘束) を動かします。" : "駆動拘束が直線 (mm) のときは、歯車の比をそのまま値の比として使います。");
  const num = (g: HTMLElement, label: string, value: number, unit: string, set: (v: number) => void) =>
    panel.expr(g, label, String(value), unit, (e) => {
      try {
        set(evalWith(values(), e));
      } catch {
        /* invalid input: keep the previous value */
      }
    });
  add.addEventListener("click", () => {
    if (!candidates.length) {
      panel.setError("連動させる拘束 (角度・メイト・フラッシュ・挿入) がもう一つ必要です");
      return;
    }
    const c: Coupling = { kind: "gear", target: candidates[0].id, z1: 20, z2: 40, radius: 20, lead: 5, lift: 10, rise: 120, dwell: 60, ret: 120, law: "cycloid" };
    list.push(c);
    const g = document.createElement("div");
    g.className = "motion-item";
    g.dataset.k = "motion-coupling";
    g.innerHTML = `<div class="motion-item-h">連動 ${list.length}</div>`;
    panel.select(g, "連動する拘束", candidates.map((x) => ({ value: x.id, label: `${x.name} (${x.type === "angle" ? "角度" : "オフセット"})` })), c.target, (v) => (c.target = v)).dataset.k = "coupling-target";
    panel.select(g, "種類", (Object.keys(COUPLING_LABELS) as CouplingKind[]).map((k) => ({ value: k, label: COUPLING_LABELS[k] })), c.kind, (v) => {
      c.kind = v as CouplingKind;
      sync();
    }).dataset.k = "coupling-kind";
    const groups: Record<CouplingKind, HTMLElement> = { gear: document.createElement("div"), rack: document.createElement("div"), screw: document.createElement("div"), cam: document.createElement("div") };
    num(groups.gear, "駆動側の歯数 z1", c.z1!, "", (v) => (c.z1 = v));
    num(groups.gear, "従動側の歯数 z2", c.z2!, "", (v) => (c.z2 = v));
    panel.checkbox(groups.gear, "内歯車 (同じ向きに回る)", false, (v) => (c.internal = v));
    num(groups.rack, "ピニオンのピッチ半径", c.radius!, "mm", (v) => (c.radius = v));
    num(groups.screw, "リード (1 回転の移動量)", c.lead!, "mm", (v) => (c.lead = v));
    num(groups.cam, "揚程", c.lift!, "mm", (v) => (c.lift = v));
    num(groups.cam, "上昇角", c.rise!, "deg", (v) => (c.rise = v));
    num(groups.cam, "停留角", c.dwell!, "deg", (v) => (c.dwell = v));
    num(groups.cam, "下降角", c.ret!, "deg", (v) => (c.ret = v));
    panel.select(groups.cam, "運動曲線", [{ value: "cycloid", label: "サイクロイド" }, { value: "harmonic", label: "単弦 (ハーモニック)" }, { value: "poly345", label: "3-4-5 多項式" }], c.law!, (v) => (c.law = v as CamLaw));
    const sync = () => Object.entries(groups).forEach(([k, el]) => (el.style.display = k === c.kind ? "" : "none"));
    Object.values(groups).forEach((el) => g.appendChild(el));
    sync();
    const del = document.createElement("button");
    del.className = "btn";
    del.textContent = "削除";
    del.addEventListener("click", () => {
      list.splice(list.indexOf(c), 1);
      g.remove();
    });
    g.appendChild(del);
    box.appendChild(g);
  });
  const baseOf = (id: string) => {
    let b = base.get(id);
    if (!b) {
      const k = env.doc.constraints.find((x) => x.id === id)!;
      let value = 0;
      try {
        value = evalWith(values(), k.offset);
      } catch {
        /* 0 */
      }
      b = { expr: k.offset, value };
      base.set(id, b);
    }
    return b;
  };
  return {
    list,
    apply(v) {
      for (const c of list) {
        const k = env.doc.constraints.find((x) => x.id === c.target);
        if (!k) continue;
        k.offset = formatNumber(baseOf(c.target).value + coupledDelta(c, v - driverStart, driverStart), 6);
      }
    },
    restore() {
      for (const [id, b] of base) {
        const k = env.doc.constraints.find((x) => x.id === id);
        if (k) k.offset = b.expr;
      }
      base.clear();
    },
  };
}
