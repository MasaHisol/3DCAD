import type { App } from "../app";
import { getCommandDef, runCommand, searchOnlyCommands } from "../commands/registry";
import { searchBoosts } from "../usability";
import { searchScore } from "../usability/suggest";
import { h, iconEl } from "./dom";

interface Entry {
  id: string;
  keywords?: string[];
  label: string;
  where: string;
  icon: string;
  shortcut?: string;
  run: () => void;
}

/** Fusion 360 / SOLIDWORKS-style command search (Ctrl+K): the ribbon commands of the shown tabs and the search-only commands of the registry. */
export function openCommandSearch(app: App) {
  document.querySelector(".cmd-search-back")?.remove();
  const entries: Entry[] = [
    ...app.ribbon.allCommands().map((c) => ({ id: c.id, keywords: getCommandDef(c.id)?.keywords, label: c.label, where: c.tab, icon: c.icon, shortcut: c.shortcut, run: c.action })),
    ...searchOnlyCommands().map((d) => ({ id: d.id, keywords: d.keywords, label: d.dynamicLabel?.(app) ?? d.label, where: d.where ?? "", icon: d.icon, shortcut: d.shortcut, run: () => runCommand(app, d) })),
  ];
  const input = h("input", { class: "cmd-input", placeholder: "コマンドを検索 (例: 押し出し、fillet、DXF)…", spellcheck: "false" });
  const list = h("div", { class: "cmd-list", role: "listbox" });
  const back = h("div", { class: "cmd-search-back" }, h("div", { class: "cmd-search" }, h("div", { class: "cmd-head" }, iconEl("search"), input), list));
  let shown: Entry[] = [];
  let sel = 0;
  const close = () => back.remove();
  const run = (e: Entry) => {
    close();
    e.run();
  };
  const aliases: Record<string, string> = {
    extrude: "押し出し", revolve: "回転", fillet: "フィレット", chamfer: "面取り", shell: "シェル", hole: "穴", sketch: "スケッチ",
    pattern: "パターン", mirror: "ミラー", loft: "ロフト", sweep: "スイープ", measure: "測定", "press pull": "プレス/プル", pushpull: "プレス/プル",
    parameter: "パラメータ", section: "断面", constraint: "拘束", mate: "メイト", export: "エクスポート", import: "インポート", line: "線分",
    circle: "円", rectangle: "長方形", dimension: "寸法", trim: "トリム", plane: "平面", drawing: "図面", bom: "部品表",
    learn: "学習", tutorial: "学習", lesson: "学習", help: "ヘルプ", viewer: "閲覧", textbook: "テキスト", mechanics: "テキスト", design: "テキスト",
  };
  const boost = searchBoosts();
  const update = () => {
    const q = input.value.trim().toLowerCase();
    const jp = Object.entries(aliases).filter(([k]) => q && k.startsWith(q)).map(([, v]) => v);
    // 段階 8: text match first, then the suggestion for the current selection and the usage count
    const seen = new Set<string>();
    shown = entries
      .filter((e) => !seen.has(e.id + e.where) && seen.add(e.id + e.where))
      .map((e) => ({ e, s: searchScore({ label: e.label, where: e.where, keywords: e.keywords, q, aliases: jp, ...boost(e.id) }) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 12)
      .map((x) => x.e);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = "";
    shown.forEach((e, i) =>
      list.appendChild(
        h(
          "button",
          { class: "cmd-item" + (i === sel ? " on" : ""), role: "option", onClick: () => run(e), onMouseenter: () => ((sel = i), update()) },
          iconEl(e.icon),
          h("span", { class: "cmd-label" }, e.label),
          h("span", { class: "cmd-where" }, e.where),
          e.shortcut ? h("kbd", {}, e.shortcut) : null,
        ),
      ),
    );
    if (!shown.length) list.appendChild(h("div", { class: "cmd-empty" }, "一致するコマンドがありません"));
  };
  input.addEventListener("input", () => ((sel = 0), update()));
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") (sel = Math.min(sel + 1, shown.length - 1)), update(), e.preventDefault();
    else if (e.key === "ArrowUp") (sel = Math.max(sel - 1, 0)), update(), e.preventDefault();
    else if (e.key === "Enter" && shown[sel]) run(shown[sel]);
  });
  back.addEventListener("pointerdown", (e) => e.target === back && close());
  document.body.appendChild(back);
  update();
  input.focus();
}
