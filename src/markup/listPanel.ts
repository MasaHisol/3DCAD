// Markup list panel (markup-list): filters (status / author / kind), click → the item's
// saved view with the anchor highlighted, status workflow buttons, replies, priority,
// comment edit, delete, CSV and PDF report.

import type { App } from "../app";
import { h, iconEl, promptDialog, toast } from "../ui/dom";
import { PropertyPanel } from "../ui/panel";
import type { Command } from "../commands/command";
import { addReply, canTransition, filterMarkup, nextStatuses, setStatus, type MarkupFilter } from "./model";
import { KIND_LABELS, PRIORITY_LABELS, STAMP_LABELS, STATUS_LABELS, type MarkupItem, type MarkupKind, type MarkupPriority, type MarkupStatus } from "./types";
import { exportMarkupCsv, exportMarkupPdf } from "./exporting";
import { STATUS_COLORS } from "./svg";

export class MarkupListCommand implements Command {
  readonly id = "markup-list";
  filter: MarkupFilter = {};
  private panel: PropertyPanel;
  private out: HTMLElement;
  private filters: HTMLElement;
  constructor(private app: App) {
    this.panel = new PropertyPanel(app.panelHost, "指摘一覧", "menu", { onOk: () => app.finishCommand(this, true), onCancel: () => app.finishCommand(this, false) }, () => app.values());
    const sec = this.panel.section("指摘");
    const L = app.markup;
    const author = h("input", { type: "text", value: L.author, "data-markup": "author", title: "指摘・返信の作成者名 (この PC に保存)" });
    author.addEventListener("change", () => (L.author = author.value.trim() || "ユーザー"));
    sec.appendChild(h("label", { class: "pp-row" }, h("span", {}, "作成者"), author));
    this.filters = h("div", { class: "markup-filters" });
    sec.appendChild(this.filters);
    this.out = h("div", { class: "markup-out" });
    sec.appendChild(this.out);
    L.onChange = () => this.render();
    L.onPinClick = (id) => this.open(id);
    this.render();
  }

  private sel(name: string, opts: [string, string][], value: string, set: (v: string) => void) {
    const s = h("select", { "data-markup-filter": name }, ...opts.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    s.addEventListener("change", () => (set(s.value), this.render()));
    return s;
  }

  open(id: string) {
    this.app.markup.goTo(id);
    this.render();
  }

  render() {
    const L = this.app.markup;
    const all = L.items();
    const authors = [...new Set(all.map((x) => x.author))];
    this.filters.innerHTML = "";
    this.filters.append(
      this.sel("status", [["", "すべての状態"], ...Object.entries(STATUS_LABELS)], this.filter.status ?? "", (v) => (this.filter.status = v as MarkupStatus | "")),
      this.sel("author", [["", "すべての作成者"], ...authors.map((a): [string, string] => [a, a])], this.filter.author ?? "", (v) => (this.filter.author = v)),
      this.sel("kind", [["", "すべての種類"], ...Object.entries(KIND_LABELS)], this.filter.kind ?? "", (v) => (this.filter.kind = v as MarkupKind | "")),
    );
    const items = filterMarkup(all, this.filter);
    this.out.innerHTML = "";
    if (!items.length) this.out.appendChild(h("p", { class: "pp-note" }, all.length ? "条件に合う指摘はありません。" : "指摘はありません。「ピン」などで追加できます。"));
    const t = h("table", { class: "kv markup-list" });
    for (const it of items) {
      const dot = h("span", { class: "markup-dot", style: `display:inline-block;width:10px;height:10px;border-radius:50%;background:${it.broken ? "#757575" : STATUS_COLORS[it.status]}` });
      t.appendChild(
        h(
          "tr",
          { class: `${it.broken ? "lost" : ""}${L.highlight === it.id ? " sel" : ""}`, "data-markup-row": it.id, onClick: () => this.open(it.id) },
          h("td", {}, dot, ` ${it.no}`),
          h("td", {}, KIND_LABELS[it.kind]),
          h("td", { class: "mk-status" }, it.broken ? "⚠ 参照切れ" : STATUS_LABELS[it.status]),
          h("td", {}, it.author),
          h("td", { class: "mk-text" }, it.text || (it.stamp ? STAMP_LABELS[it.stamp] : "")),
        ),
      );
    }
    if (items.length) this.out.appendChild(t);
    const cur = all.find((x) => x.id === L.highlight);
    if (cur) this.out.appendChild(this.detail(cur));
    this.out.appendChild(
      h(
        "div",
        { class: "btn-row" },
        h("button", { class: "btn", onClick: () => ((L.visible = !L.visible), L.draw(), this.render()) }, iconEl(L.visible ? "eyeOff" : "eye"), L.visible ? "隠す" : "表示"),
        h("button", { class: "btn", "data-markup": "csv", onClick: () => exportMarkupCsv(this.app) }, iconEl("export"), "CSV"),
        h("button", { class: "btn", "data-markup": "save", title: "マークアップを保存", onClick: () => void import("./sidecar").then((m) => m.saveMarkup(this.app)) }, iconEl("save"), L.source ? "別ファイルに保存" : "保存"),
        h("button", { class: "btn", "data-markup": "pdf", onClick: () => void exportMarkupPdf(this.app) }, iconEl("export"), "PDF レポート"),
      ),
    );
  }

  private edit(label: string, id: string, fn: (it: MarkupItem) => void) {
    this.app.markup.mutate(label, (items) => {
      const it = items.find((x) => x.id === id);
      if (it) fn(it);
    });
  }

  /** Change an item's status (workflow checked). */
  setStatus(id: string, to: MarkupStatus) {
    const by = this.app.markup.author;
    const cur = this.app.markup.items().find((x) => x.id === id);
    if (!cur || !canTransition(cur.status, to)) return void toast(`この状態には変更できません`, "warn");
    this.edit(`指摘の状態を${STATUS_LABELS[to]}に変更`, id, (it) => setStatus(it, to, by));
  }
  reply(id: string, text: string) {
    if (!text.trim()) return;
    const by = this.app.markup.author;
    this.edit("指摘に返信", id, (it) => addReply(it, by, text.trim()));
  }
  remove(id: string) {
    this.app.markup.mutate("指摘を削除", (items) => {
      const i = items.findIndex((x) => x.id === id);
      if (i >= 0) items.splice(i, 1);
    });
  }

  private detail(it: MarkupItem): HTMLElement {
    const box = h("div", { class: "markup-detail", "data-markup-detail": it.id });
    box.appendChild(h("div", { class: "pp-note" }, `${it.no}. ${KIND_LABELS[it.kind]} — ${it.author} (${it.created.slice(0, 16).replace("T", " ")})${it.broken ? " — 指摘先の面・エッジが見つかりません" : ""}`));
    box.appendChild(h("p", { class: "mk-body" }, it.text || "—"));
    const pri = h("select", { "data-markup": "priority" }, ...(Object.entries(PRIORITY_LABELS) as [MarkupPriority, string][]).map(([v, l]) => h("option", { value: v, selected: v === it.priority }, `優先度 ${l}`)));
    pri.addEventListener("change", () => this.edit("指摘の優先度", it.id, (x) => (x.priority = pri.value as MarkupPriority)));
    box.appendChild(
      h(
        "div",
        { class: "btn-row" },
        ...nextStatuses(it.status).map((s) => h("button", { class: "btn", "data-markup-status": s, onClick: () => this.setStatus(it.id, s) }, s === "open" ? "再オープン" : `${STATUS_LABELS[s]}にする`)),
        pri,
      ),
    );
    for (const hs of it.history) box.appendChild(h("div", { class: "mk-hist pp-note" }, `${STATUS_LABELS[hs.from]} → ${STATUS_LABELS[hs.to]} (${hs.by}, ${hs.at.slice(0, 16).replace("T", " ")})`));
    for (const r of it.replies) box.appendChild(h("div", { class: "mk-reply" }, h("b", {}, r.author), `: ${r.text}`));
    const input = h("input", { type: "text", placeholder: "返信を入力して Enter", "data-markup": "reply" });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.reply(it.id, input.value);
      e.stopPropagation();
    });
    box.appendChild(input);
    box.appendChild(
      h(
        "div",
        { class: "btn-row" },
        h("button", { class: "icon-btn small", title: "コメントを編集", onClick: () => void promptDialog("指摘のコメント", "コメント", it.text).then((v) => v !== null && this.edit("指摘のコメントを編集", it.id, (x) => ((x.text = v), (x.updated = new Date().toISOString())))) }, iconEl("edit")),
        h("button", { class: "icon-btn small", title: "削除", "data-markup": "delete", onClick: () => this.remove(it.id) }, iconEl("trash")),
      ),
    );
    return box;
  }

  ok() {
    this.close();
  }
  cancel() {
    this.close();
  }
  private close() {
    this.app.markup.onChange = null;
    this.app.markup.onPinClick = (id) => this.app.markup.goTo(id);
    this.panel.close();
  }
}
