// 段階 8 カスタマイズ: the オプション dialog (マウス操作, ショートカット, リボン, コマンド提案, 書き出し・プリセット).
// Every change applies at once and is stored (localStorage).
import type { App } from "../app";
import { COMMAND_DEFS, getCommandDef, RIBBON_LAYOUT, shortcutOf } from "../commands/registry";
import { confirmDialog, download, h, iconEl, modal, pickFile, toast } from "../ui/dom";
import { checkboxField, selectField, textField } from "../ui/kit/fields";
import { tabs } from "../ui/kit/toolbar";
import { NAV_PRESETS, type NavPreset } from "../viewer/viewport/navPresets";
import { clearUsage, exportSettings, importSettings, setPrefs, usability } from ".";
import { bind, conflictsFor, findConflicts, rebindable, resetKey, shortcutOfEvent } from "./keymap";
import { loadPresets, storePresets, type UserPrefs } from "./prefs";
import { moveCommand, setHidden, tabCommandIds } from "./ribbonCustom";

const ENV_LABEL: Record<string, string> = { part: "パーツ", sketch: "スケッチ", assembly: "アセンブリ", drawing: "図面" };
let ribbonTab: string | undefined;
const label = (id: string) => getCommandDef(id)?.label ?? id;

export function openSettingsDialog(app: App, page = "mouse") {
  const p = () => usability.prefs;
  const apply = (next: UserPrefs, rerender = true) => {
    setPrefs(app, next);
    if (rerender) t.select(current);
  };
  let current = page;
  const pages = [
    { id: "mouse", label: "マウス操作", render: () => mousePage(p(), apply) },
    { id: "keys", label: "ショートカット", render: () => keysPage(p(), apply) },
    { id: "ribbon", label: "リボン", render: () => ribbonPage(p(), apply) },
    { id: "suggest", label: "コマンド提案", render: () => suggestPage(p(), apply) },
    { id: "presets", label: "書き出し・プリセット", render: () => presetsPage(app, p(), apply) },
  ].map((x) => ({ ...x, render: () => ((current = x.id), x.render()) }));
  const t = tabs("オプション", pages, page);
  modal({ title: "オプション", icon: "settings", width: 640, body: h("div", { class: "settings us-settings" }, t.el), buttons: [{ label: "閉じる", primary: true }] });
}

type Apply = (p: UserPrefs, rerender?: boolean) => void;

function mousePage(p: UserPrefs, apply: Apply): HTMLElement {
  const help = h("p", { class: "muted us-nav-help" });
  const upd = (v: string) => (help.textContent = NAV_PRESETS.find((x) => x.id === v)!.help + "。ホイール: ズーム、Alt+左ドラッグ: オービット (共通)");
  const wheel = checkboxField({ label: "ホイールのズーム方向を反転", value: p.invertWheel, onChange: (v) => apply({ ...p, invertWheel: v }, false) });
  const preset = selectField({
    label: "操作プリセット",
    options: NAV_PRESETS.map((x) => ({ value: x.id, label: x.label })),
    value: p.nav,
    onChange: (v) => {
      const d = NAV_PRESETS.find((x) => x.id === v)!;
      upd(v);
      wheel.input.checked = d.invertWheel;
      apply({ ...p, nav: v as NavPreset, invertWheel: d.invertWheel }, false);
      toast(`マウス操作: ${d.label} 方式`, "ok", 2000);
    },
  });
  preset.select.dataset.us = "nav";
  upd(p.nav);
  return h("div", { class: "us-page" }, h("h3", {}, "マウス操作"), preset.el, help, wheel.el, h("p", { class: "muted" }, "普段お使いの CAD に合わせて選ぶと、同じ感覚で画面を操作できます。ホイールの向きはプリセットの既定に合わせて切り替わります。"));
}

function keysPage(p: UserPrefs, apply: Apply): HTMLElement {
  const defs = COMMAND_DEFS.filter(rebindable);
  const filter = textField({ label: "絞り込み", value: "", placeholder: "コマンド名・キー", onChange: () => {} });
  const list = h("div", { class: "us-keys" });
  const conflicts = findConflicts(COMMAND_DEFS, p.keys);
  const warn = conflicts.length
    ? h("div", { class: "us-warn", role: "alert" }, ...conflicts.map((c) => h("div", {}, `${ENV_LABEL[c.env]}: ${c.key} — ${c.reserved ? "アプリが使うキー" : "重複"} (${c.ids.map(label).join("、")})`)))
    : null;
  const capture = (id: string, btn: HTMLButtonElement) => {
    btn.textContent = "キーを押す…";
    btn.classList.add("capturing");
    const done = () => (window.removeEventListener("keydown", onKey, true), btn.classList.remove("capturing"));
    const onKey = (e: KeyboardEvent) => {
      if (["Shift", "Control", "Meta", "Alt"].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      done();
      if (e.key === "Escape") return apply(p);
      if (e.key === "Backspace" || e.key === "Delete") return apply({ ...p, keys: bind(COMMAND_DEFS, p.keys, id, "") });
      const k = shortcutOfEvent(e);
      if (!k) return toast("割り当てられるのは英字 1 文字か Ctrl+Shift+英字 です", "warn"), apply(p);
      const c = conflictsFor(COMMAND_DEFS, p.keys, id, k);
      if (c.includes("reserved")) return toast(`${k} はアプリが使うキーです`, "warn"), apply(p);
      if (!c.length) return apply({ ...p, keys: bind(COMMAND_DEFS, p.keys, id, k) });
      void confirmDialog("ショートカットの重複", `${k} は「${c.map(label).join("」「")}」に割り当て済みです。置き換えますか? (元のコマンドは未割り当てになります)`, "置き換え").then((ok) =>
        apply(ok ? { ...usability.prefs, keys: bind(COMMAND_DEFS, usability.prefs.keys, id, k, true) } : usability.prefs),
      );
    };
    window.addEventListener("keydown", onKey, true);
  };
  const render = () => {
    const q = filter.input.value.trim().toLowerCase();
    list.replaceChildren(
      ...defs
        .filter((d) => !q || d.label.toLowerCase().includes(q) || d.id.includes(q) || (shortcutOf(d) ?? "").toLowerCase() === q)
        .map((d) => {
          const k = shortcutOf(d);
          const changed = d.id in p.keys;
          const btn = h("button", { class: "key-cap" + (changed ? " changed" : ""), "data-cmd": d.id, title: "クリックして新しいキーを押す (Backspace: 解除、Esc: 取消)" }, k ?? "—");
          btn.addEventListener("click", () => capture(d.id, btn));
          return h(
            "div",
            { class: "us-key-row" },
            iconEl(d.icon),
            h("span", { class: "us-key-label" }, d.label),
            h("span", { class: "muted us-key-env" }, d.envs === "all" ? "" : d.envs.map((e) => ENV_LABEL[e]).join("・")),
            btn,
            h("button", { class: "btn small", disabled: !changed, title: "既定に戻す", onClick: () => apply({ ...p, keys: resetKey(p.keys, d.id) }) }, "既定"),
          );
        }),
    );
  };
  filter.input.addEventListener("input", render);
  render();
  return h(
    "div",
    { class: "us-page" },
    h("h3", {}, "キーボード ショートカット"),
    h("p", { class: "muted" }, "英字 1 文字か Ctrl+Shift+英字 を割り当てられます。同じ環境で重複すると警告します。"),
    warn,
    filter.el,
    list,
    h("div", { class: "us-actions" }, h("button", { class: "btn", "data-us": "keys-reset", onClick: () => apply({ ...p, keys: resetKey(p.keys) }) }, "すべて既定に戻す")),
  );
}

function ribbonPage(p: UserPrefs, apply: Apply): HTMLElement {
  const tabsL = RIBBON_LAYOUT;
  const sel = ribbonTab ?? tabsL.find((t) => t.id === "model")?.id ?? tabsL[0].id;
  const tab = tabsL.find((t) => t.id === sel) ?? tabsL[0];
  const pick = selectField({
    label: "タブ",
    options: tabsL.map((t) => ({ value: t.id, label: t.label + (t.contextual ? " (状況依存)" : "") })),
    value: tab.id,
    onChange: (v) => ((ribbonTab = v), apply(p)),
  });
  pick.select.dataset.us = "ribbon-tab";
  const c = p.ribbon;
  const order = c.order[tab.id] ?? [];
  const ids = [...new Set([...order.filter((id) => tabCommandIds(tab).includes(id)), ...tabCommandIds(tab)])];
  const rows = ids.map((id) => {
    const hidden = c.hidden.includes(`${tab.id}:${id}`);
    const mine = c.myTab.includes(id);
    const vis = h("input", { type: "checkbox", checked: !hidden, "data-hide": id, title: "リボンに表示" });
    vis.addEventListener("change", () => apply({ ...p, ribbon: setHidden(c, tab.id, id, !vis.checked) }));
    return h(
      "div",
      { class: "us-rb-row" + (hidden ? " off" : "") },
      vis,
      iconEl(getCommandDef(id)?.icon ?? ""),
      h("span", { class: "us-key-label" }, label(id)),
      h("button", { class: "icon-btn", title: "上へ", "aria-label": `${label(id)} を上へ`, onClick: () => apply({ ...p, ribbon: moveCommand(c, tab, id, -1) }) }, "↑"),
      h("button", { class: "icon-btn", title: "下へ", "aria-label": `${label(id)} を下へ`, onClick: () => apply({ ...p, ribbon: moveCommand(c, tab, id, 1) }) }, "↓"),
      h(
        "button",
        { class: "btn small" + (mine ? " primary" : ""), "data-my": id, onClick: () => apply({ ...p, ribbon: { ...c, myTab: mine ? c.myTab.filter((x) => x !== id) : [...c.myTab, id] } }) },
        mine ? "マイタブから外す" : "マイタブに追加",
      ),
    );
  });
  const my = c.myTab.length
    ? h(
        "div",
        { class: "us-my" },
        ...c.myTab.map((id, i) =>
          h(
            "span",
            { class: "us-chip" },
            label(id),
            h(
              "button",
              {
                class: "icon-btn",
                title: "左へ",
                onClick: () => {
                  if (!i) return;
                  const m = [...c.myTab];
                  [m[i - 1], m[i]] = [m[i], m[i - 1]];
                  apply({ ...p, ribbon: { ...c, myTab: m } });
                },
              },
              "←",
            ),
          ),
        ),
      )
    : h("p", { class: "muted" }, "「マイタブに追加」したコマンドがリボン右端の「マイタブ」に並びます。");
  return h(
    "div",
    { class: "us-page" },
    h("h3", {}, "リボンのカスタマイズ"),
    pick.el,
    h("div", { class: "us-rb-list" }, ...rows),
    h("h3", {}, "マイタブ"),
    my,
    h("div", { class: "us-actions" }, h("button", { class: "btn", onClick: () => apply({ ...p, ribbon: { hidden: [], order: {}, myTab: [] } }) }, "リボンを既定に戻す")),
  );
}

function suggestPage(p: UserPrefs, apply: Apply): HTMLElement {
  const on = checkboxField({ label: "選択と直前の操作から次のコマンドを提案する", value: p.suggest, onChange: (v) => apply({ ...p, suggest: v }, false) });
  on.input.dataset.us = "suggest";
  const n = Object.values(usability.stats.counts).reduce((a, b) => a + b, 0);
  return h(
    "div",
    { class: "us-page" },
    h("h3", {}, "コマンド提案"),
    on.el,
    h("p", { class: "muted" }, "ビュー下部に 3〜5 個の候補を表示します。Alt+1〜5 で実行、Tab で候補に移動 (←→ / Tab で切り替え、Esc で閉じる)。提案はこのパソコンの中だけで計算し、外部には送りません。"),
    h("p", {}, `記録した操作: ${n} 回`),
    h("div", { class: "us-actions" }, h("button", { class: "btn", onClick: () => (clearUsage(), apply(p)) }, "操作の記録を消去")),
  );
}

function presetsPage(app: App, p: UserPrefs, apply: Apply): HTMLElement {
  const presets = loadPresets();
  const name = textField({ label: "プリセット名", value: "", placeholder: "例: 自宅用", onChange: () => {} });
  name.input.dataset.us = "preset-name";
  const save = () => {
    const n = name.input.value.trim();
    if (!n) return toast("名前を入力してください", "warn");
    storePresets({ ...presets, [n]: p });
    toast(`プリセット「${n}」を保存しました`, "ok", 2000);
    apply(p);
  };
  const doImport = async () => {
    const f = await pickFile(".json,application/json");
    if (!f) return;
    try {
      importSettings(app, await f.text());
      toast("設定を読み込みました", "ok", 2000);
      apply(usability.prefs);
    } catch (e) {
      toast(`読み込めません: ${(e as Error).message}`, "error");
    }
  };
  return h(
    "div",
    { class: "us-page" },
    h("h3", {}, "設定の書き出し・読み込み"),
    h("p", { class: "muted" }, "マウス操作・ショートカット・リボン・コマンド提案の設定を JSON ファイルにまとめます。"),
    h(
      "div",
      { class: "us-actions" },
      h("button", { class: "btn", "data-us": "export", onClick: () => download("3dcad-settings.json", exportSettings(), "application/json") }, "書き出し…"),
      h("button", { class: "btn", "data-us": "import", onClick: () => void doImport() }, "読み込み…"),
    ),
    h("h3", {}, "プリセット"),
    name.el,
    h("div", { class: "us-actions" }, h("button", { class: "btn", "data-us": "preset-save", onClick: save }, "現在の設定を保存")),
    ...Object.keys(presets).map((k) =>
      h(
        "div",
        { class: "us-key-row" },
        h("span", { class: "us-key-label" }, k),
        h("button", { class: "btn small", "data-preset": k, onClick: () => (apply(presets[k]), toast(`プリセット「${k}」を適用しました`, "ok", 2000)) }, "適用"),
        h(
          "button",
          {
            class: "btn small",
            onClick: () => {
              const m = { ...presets };
              delete m[k];
              storePresets(m);
              apply(p);
            },
          },
          "削除",
        ),
      ),
    ),
  );
}
