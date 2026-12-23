// 「締結具の一括挿入」: recognise the hole chains of the assembly (or of the selected
// components), choose bolt / washer / nut sizes and standard lengths, and place them.
import { uid } from "../../core/document";
import type { Vec3 } from "../../core/types";
import { libFamily } from "../../library/standard";
import { h, toast } from "../../ui/dom";
import { checkboxField, dialog, selectField } from "../../ui/kit";
import type { AssemblyEnv } from "../env";
import { assemblyHoles, holeChains, type Box } from "./holes";
import { DEFAULT_FASTENER_OPTIONS, planFastener, type FastenerOptions, type FastenerPlan } from "./select";

let last: FastenerOptions = { ...DEFAULT_FASTENER_OPTIONS };

/** Plans for every recognised hole chain (selected components only when some are selected). */
export async function planFasteners(a: AssemblyEnv, o: FastenerOptions = last): Promise<FastenerPlan[]> {
  await a.update();
  const boxOf = (partId: string): Box | null => {
    const bodies = a.parts.get(partId)?.bodies ?? [];
    if (!bodies.length) return null;
    const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const b of bodies)
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], b.bbox[0][i]);
        hi[i] = Math.max(hi[i], b.bbox[1][i]);
      }
    return [lo, hi];
  };
  const sel = new Set([...a.selected].filter((id) => a.doc.components.some((c) => c.id === id)));
  const chains = holeChains(assemblyHoles(a.doc, boxOf)).filter((c) => !sel.size || c.holes.some((x) => sel.has(x.comp)));
  return chains.map((c) => planFastener(c, o)).filter((p): p is FastenerPlan => !!p && (p.chain.holes.length > 1 || p.chain.tapped || !!o.nut));
}

/** Adds the planned parts (one part per size, shared) and components as one undo step. */
export function insertFasteners(a: AssemblyEnv, plans: FastenerPlan[]): number {
  let n = 0;
  a.store.mutate("締結具を挿入", (d) => {
    for (const p of plans)
      for (const it of p.items) {
        const doc = libFamily(it.family)!.build(it.size, it.length);
        const num = doc.iprops["パーツ番号"];
        let part = d.parts.find((x) => x.doc?.iprops?.["パーツ番号"] === num);
        if (!part) {
          part = { id: uid("pt"), name: doc.name, kind: "part", doc };
          d.parts.push(part);
        }
        const k = d.components.filter((c) => c.partId === part!.id).length + 1;
        d.components.push({ id: uid("cm"), name: `${part.name}:${k}`, partId: part.id, matrix: it.matrix, grounded: false });
        n++;
      }
  });
  void a.update();
  return n;
}

export async function openFastenerDialog(a: AssemblyEnv) {
  const o: FastenerOptions = { ...last };
  const table = h("div", { class: "fst-table" });
  const refresh = async () => {
    const plans = await planFasteners(a, o);
    const rows = plans.map((p, i) =>
      h("tr", { class: "fst-row" }, h("td", {}, String(i + 1)), h("td", {}, p.size), h("td", {}, `${p.length}`), h("td", {}, `${p.chain.grip.toFixed(1)}`), h("td", {}, `${p.chain.holes.length}${p.chain.tapped ? " (ねじ穴)" : ""}`), h("td", {}, p.warning ?? "")),
    );
    table.replaceChildren(
      plans.length
        ? h("table", { class: "kit-table" }, h("thead", {}, h("tr", {}, ...["#", "呼び", "長さ mm", "締付け厚 mm", "穴の数", "注意"].map((t) => h("th", {}, t)))), h("tbody", {}, ...rows))
        : h("div", {}, "締結できる穴が見つかりません (穴フィーチャ・円柱の切り取り・円の押し出し切り取りを認識します)"),
    );
    return plans;
  };
  const body = h(
    "div",
    { class: "fst-body" },
    h("p", { class: "hint" }, a.selected.size ? "選択したコンポーネントの穴に締結具を挿入します。" : "アセンブリ内のすべての穴 (同軸に重なった穴は 1 本の締結具) に挿入します。"),
    selectField({ label: "ボルト", value: o.bolt, options: [{ value: "iso4017", label: "六角ボルト (ISO 4017)" }, { value: "iso4762", label: "六角穴付きボルト (ISO 4762)" }], onChange: (v) => ((o.bolt = v as FastenerOptions["bolt"]), void refresh()) }).el,
    checkboxField({ label: "座金 (ISO 7089)", value: o.washer, onChange: (v) => ((o.washer = v), void refresh()) }).el,
    checkboxField({ label: "ナット (ISO 4032, 貫通穴のみ)", value: o.nut, onChange: (v) => ((o.nut = v), void refresh()) }).el,
    selectField({ label: "ねじ込み長さ", value: String(o.engagement), options: [{ value: "1", label: "1.0d (鋼)" }, { value: "1.5", label: "1.5d (標準)" }, { value: "2", label: "2.0d (アルミ)" }], onChange: (v) => ((o.engagement = Number(v)), void refresh()) }).el,
    table,
  );
  void refresh();
  dialog({
    title: "締結具の一括挿入",
    icon: "thread",
    body,
    width: 620,
    buttons: [
      {
        label: "挿入",
        primary: true,
        onClick: async () => {
          last = { ...o };
          const plans = await planFasteners(a, o);
          if (!plans.length) {
            toast("締結できる穴がありません", "warn");
            return false;
          }
          const n = insertFasteners(a, plans);
          toast(`${plans.length} 箇所に締結具 ${n} 個を挿入しました`, "ok");
          return true;
        },
      },
      { label: "キャンセル" },
    ],
  });
}
