// ヘルプの索引の下に、座学テキスト・レッスン・用語・公式の全文検索の結果を出す (検索ワーカーを使う)。
import type { App } from "../app";
import { h } from "../ui/dom";

export function fullTextSection(app: App, q: string, close: () => void): HTMLElement {
  const box = h("div", { class: "help-fulltext" }, h("div", { class: "help-cat" }, "座学・レッスン・用語・公式"), h("div", { class: "help-empty" }, "検索中…"));
  void Promise.all([import("../search/client"), import("../search/appPane")]).then(async ([c, ui]) => {
    const r = await c.searchAll(q, ["textbook", "lesson", "glossary", "formula"], 8);
    if (!box.isConnected) return;
    box.lastChild!.remove();
    if (!r.hits.length) box.appendChild(h("div", { class: "help-empty" }, "一致するものはありません"));
    for (const hit of r.hits) box.appendChild(ui.hitRow(app, hit, q, close));
  });
  return box;
}
