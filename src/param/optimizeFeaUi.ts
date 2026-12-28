// Analysis conditions of the 寸法の最適化 dialog (compliance / stress / disp variables).
import { FEA_MATERIALS } from "../analysis/fea";
import { h } from "../ui/dom";
import { BOX_FACES, type BoxFace, type FeaSpec } from "./feaObjective";

const FACE_LABEL: Record<BoxFace, string> = { xmin: "X 最小の面", xmax: "X 最大の面", ymin: "Y 最小の面", ymax: "Y 最大の面", zmin: "Z 最小の面", zmax: "Z 最大の面" };

export function feaFields(prev?: FeaSpec): { el: HTMLElement; spec(): FeaSpec } {
  const sel = (cls: string, v: string, opts: [string, string][]) => {
    const s = h("select", { class: `field-input ${cls}` }, ...opts.map(([k, l]) => h("option", { value: k }, l))) as HTMLSelectElement;
    s.value = v;
    return s;
  };
  const faces = BOX_FACES.map((f) => [f, FACE_LABEL[f]] as [string, string]);
  const fixed = sel("opt-fea-fixed", prev?.fixed ?? "xmin", faces);
  const load = sel("opt-fea-load", prev?.load ?? "xmax", faces);
  const mat = sel("opt-fea-mat", prev?.material ?? "鋼", Object.keys(FEA_MATERIALS).map((k) => [k, k]));
  const force = h("input", { class: "field-input opt-fea-force", value: (prev?.force ?? [0, 0, -1000]).join(", "), title: "X, Y, Z (N)" }) as HTMLInputElement;
  const el = h(
    "details",
    { class: "opt-fea" },
    h("summary", {}, "解析条件 (コンプライアンス・応力・変位を使うとき)"),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "固定面"), h("span", { class: "field-ctl" }, fixed)),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "荷重面"), h("span", { class: "field-ctl" }, load)),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "荷重 X, Y, Z (N)"), h("span", { class: "field-ctl" }, force)),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "材料"), h("span", { class: "field-ctl" }, mat)),
    h("p", { class: "muted" }, "試すたびに線形静解析 (ボクセル有限要素、約 4000 要素) をジョブとして実行します。面は外形の最小・最大の平面で指定するので、寸法が変わっても追従します。"),
  );
  return {
    el,
    spec: () => {
      const f = force.value.split(/[,\s]+/).filter(Boolean).map(Number);
      return { fixed: fixed.value as BoxFace, load: load.value as BoxFace, force: [f[0] || 0, f[1] || 0, f[2] || 0], material: mat.value };
    },
  };
}
