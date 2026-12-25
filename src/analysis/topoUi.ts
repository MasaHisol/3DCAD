// Stage 7 形状最適化: extra SIMP settings in the analysis panel (update rule,
// filter, symmetry, minimum member size, extrusion / draw direction).
import type { PropertyPanel } from "../ui/panel";
import type { Axis, TopoOptions } from "./topo";

type Extra = Omit<TopoOptions, "volFrac" | "iterations">;
const AXES: { value: string; label: string }[] = [{ value: "", label: "なし" }, { value: "x", label: "X 方向" }, { value: "y", label: "Y 方向" }, { value: "z", label: "Z 方向" }];

export function topoOptionFields(p: PropertyPanel, sec: HTMLElement, o: Extra) {
  const tag = (el: HTMLElement, k: string) => ((el.dataset.k = k), el);
  tag(p.select(sec, "更新方法", [{ value: "oc", label: "最適性規準法 (OC)" }, { value: "mma", label: "移動漸近線法 (MMA)" }], o.update ?? "oc", (v) => (o.update = v as Extra["update"])), "topoUpdate");
  tag(p.select(sec, "フィルター", [{ value: "density", label: "密度フィルター" }, { value: "sensitivity", label: "感度フィルター" }], o.filter ?? "density", (v) => (o.filter = v as Extra["filter"])), "topoFilter");
  tag(p.select(sec, "対称面 (法線)", AXES, o.symmetry?.[0] ?? "", (v) => (o.symmetry = v ? [v as Axis] : undefined)), "topoSym");
  tag(p.select(sec, "押し出し方向 (断面一定)", AXES, o.extrusion ?? "", (v) => (o.extrusion = (v || undefined) as Axis | undefined)), "topoExtrude");
  tag(p.select(sec, "型抜き方向 (+方向に抜く)", AXES, o.draw ?? "", (v) => (o.draw = (v || undefined) as Axis | undefined)), "topoDraw");
  p.expr(sec, "最小部材サイズ", String(o.minMember ?? 0), "mm", (e) => (o.minMember = Number(e) || undefined));
  p.note(sec, "製造上の制約: 対称面は形状の中心を通ります。押し出しは指定方向に断面が一定、型抜きは指定方向へ型を抜けるようアンダーカットを作りません。最小部材サイズより細い部材はできにくくなります。結果の表面は平滑化してから STL / ボディにします。");
}
