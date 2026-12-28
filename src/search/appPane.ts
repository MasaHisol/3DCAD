// CAD ウィンドウ側の全文検索 (学習センターのタブとヘルプの検索欄から使う)。
// 座学テキストの章は該当箇所を開き、レッスンはその場で開始、ヘルプはヘルプ画面で開く。
import type { App } from "../app";
import { h } from "../ui/dom";
import { DOC_TYPE_LABEL, type DocType } from "./engine";
import { searchAll } from "./client";
import type { HitDto } from "./protocol";

const openTb = (hash: string) => window.open(`textbook.html#/${hash}`, "3dcad-textbook");

/** Open a search hit where it lives. `close` closes the calling dialog first when the hit stays in this window. */
export function openHit(app: App, hit: HitDto, q: string, close: () => void) {
  const { id, type } = hit.doc;
  const e = encodeURIComponent;
  if (type === "textbook") openTb(`c/${e(id)}?hit=${e(q)}`);
  else if (type === "glossary") openTb(`glossary/${e(id)}`);
  else if (type === "formula") openTb(`formulas/${e(id)}`);
  else if (type === "lesson") {
    close();
    void import("../learn/lazy").then((m) => m.startLessonById(app, id));
  } else if (type === "help") {
    close();
    void import("../help").then((m) => m.openHelp(app, id));
  } else if (type === "exercise") void import("../learn/lazy").then((m) => m.openLearningCenter(app));
}

/** Result row (button) for a hit. */
export function hitRow(app: App, hit: HitDto, q: string, close: () => void): HTMLElement {
  return h(
    "button",
    { class: "sr-hit", "data-type": hit.doc.type, "data-id": hit.doc.id, onClick: () => openHit(app, hit, q, close) },
    h("span", { class: "sr-type" }, DOC_TYPE_LABEL[hit.doc.type]),
    h("b", {}, hit.doc.title),
    h("small", {}, hit.doc.sub ?? ""),
    h("p", { html: hit.snippet }),
  );
}

/** Search box + type filters + results (learning center tab). */
export function searchPane(app: App, close: () => void): HTMLElement {
  const input = h("input", { class: "field-input ln-search sr-input", type: "search", placeholder: "座学テキスト・レッスン・ヘルプ・用語・公式を検索 (例: たわみ、はめあい、fillet)…", spellcheck: "false" });
  let type: DocType | "" = "";
  const filters = h("div", { class: "sr-filters" });
  const stat = h("div", { class: "sr-stat" }, "語を入力すると、全文から探します (ひらがな/カタカナ・全角/半角・大文字/小文字は区別しません)。");
  const list = h("div", { class: "sr-list" });
  let seq = 0;
  const run = async () => {
    const q = input.value.trim();
    const my = ++seq;
    if (!q) {
      list.innerHTML = "";
      return;
    }
    stat.textContent = "検索中…";
    const r = await searchAll(q, type ? [type] : undefined, 40);
    if (my !== seq) return;
    stat.textContent = r.hits.length ? `${r.hits.length} 件 (${r.ms.toFixed(1)} ms)` : "一致するものはありません";
    list.innerHTML = "";
    for (const hit of r.hits) list.appendChild(hitRow(app, hit, q, close));
  };
  const renderFilters = () => {
    filters.innerHTML = "";
    for (const [t, l] of [["", "すべて"], ...Object.entries(DOC_TYPE_LABEL)] as [DocType | "", string][])
      filters.appendChild(h("button", { class: "sr-filter" + (t === type ? " on" : ""), onClick: () => ((type = t), renderFilters(), void run()) }, l));
  };
  renderFilters();
  let timer = 0;
  input.addEventListener("input", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void run(), 120);
  });
  input.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") list.querySelector<HTMLElement>(".sr-hit")?.click();
  });
  setTimeout(() => input.focus(), 0);
  return h("div", { class: "sr-pane" }, input, filters, stat, list);
}
