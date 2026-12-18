// Review report of the markup items: CSV (one row per item, replies joined) and a printable
// HTML page (one section per item with its screenshot) that the desktop app saves as PDF
// (same route as the analysis PDF report, src/analysis/ui.ts).

import { markdownToHtml } from "../analysis/reportHtml";
import { KIND_LABELS, PRIORITY_LABELS, STAMP_LABELS, STATUS_LABELS, type MarkupItem } from "./types";

const csvCell = (s: string | number) => {
  const t = String(s);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};
const date = (iso: string) => iso.replace("T", " ").slice(0, 16);
const md = (s: string) => s.replace(/\|/g, "／").replace(/\n/g, " ");

export const CSV_HEADER = ["番号", "種類", "状態", "優先度", "作成者", "作成日時", "更新日時", "内容", "スタンプ", "寸法 (mm)", "参照", "返信"];

export function markupCsv(items: readonly MarkupItem[]): string {
  const rows = [CSV_HEADER];
  for (const it of items)
    rows.push([
      String(it.no),
      KIND_LABELS[it.kind],
      STATUS_LABELS[it.status],
      PRIORITY_LABELS[it.priority],
      it.author,
      date(it.created),
      date(it.updated),
      it.text,
      it.stamp ? STAMP_LABELS[it.stamp] : "",
      it.dim ? it.dim.value.toFixed(3) : "",
      it.broken ? "参照切れ" : it.anchor.type === "ref" ? `${it.anchor.ref.kind === "face" ? "面" : "エッジ"}` : it.anchor.type === "point" ? "点" : "画面",
      it.replies.map((r) => `${r.author}: ${r.text}`).join(" / "),
    ]);
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Printable report: summary table and one section per item (screenshot, status history, replies). */
export function markupReportHtml(title: string, items: readonly MarkupItem[], images: Record<string, string> = {}): string {
  const counts = (["open", "resolved", "verified"] as const).map((s) => `${STATUS_LABELS[s]} ${items.filter((x) => x.status === s).length}`).join(" / ");
  const lines = [`# 指摘レポート — ${title}`, ``, `件数 ${items.length} (${counts})`, ``, `| 番号 | 種類 | 状態 | 作成者 | 内容 |`, `|---|---|---|---|---|`];
  for (const it of items) lines.push(`| ${it.no} | ${KIND_LABELS[it.kind]} | ${STATUS_LABELS[it.status]} | ${md(it.author)} | ${md(it.text || (it.stamp ? STAMP_LABELS[it.stamp] : ""))} |`);
  let html = markdownToHtml(lines.join("\n"));
  for (const it of items) {
    const sec = [`## ${it.no}. ${KIND_LABELS[it.kind]}${it.stamp ? ` (${STAMP_LABELS[it.stamp]})` : ""} — ${STATUS_LABELS[it.status]}`, ``, `| 項目 | 値 |`, `|---|---|`, `| 作成者 | ${md(it.author)} (${date(it.created)}) |`, `| 優先度 | ${PRIORITY_LABELS[it.priority]} |`, `| 内容 | ${md(it.text) || "—"} |`];
    if (it.dim) sec.push(`| 寸法 | ${it.dim.value.toFixed(3)} mm |`);
    if (it.broken) sec.push(`| 参照 | 参照切れ (指摘先の面・エッジが見つかりません) |`);
    for (const h of it.history) sec.push(`| 状態変更 | ${STATUS_LABELS[h.from]} → ${STATUS_LABELS[h.to]} (${md(h.by)}, ${date(h.at)}) |`);
    for (const r of it.replies) sec.push(`| 返信 | ${md(r.author)}: ${md(r.text)} (${date(r.at)}) |`);
    html += `<section class="mk">${markdownToHtml(sec.join("\n"))}${images[it.id] ? `<img src="${images[it.id]}"/>` : ""}</section>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><title>指摘レポート</title><style>
@page{size:A4;margin:15mm}body{font-family:'Yu Gothic UI','Hiragino Sans','Noto Sans CJK JP',sans-serif;font-size:10pt;color:#111}
h1{font-size:16pt;border-bottom:2px solid #333;padding-bottom:4px}h2{font-size:12pt;margin-top:14px;border-left:4px solid #d0574a;padding-left:6px}
table{border-collapse:collapse;width:100%;margin:6px 0}th,td{border:1px solid #999;padding:3px 6px;text-align:left}th{background:#f6eeee}
img{max-width:100%;max-height:110mm;border:1px solid #ccc}section.mk{page-break-inside:avoid}
</style></head><body>${html}</body></html>`;
}

/** Desktop app: save as PDF; browser: open the print dialog (or download the HTML). Returns how it went. */
export async function printReport(html: string, file: string, download: (name: string, data: string, type: string) => void): Promise<"pdf" | "print" | "html" | "cancel"> {
  const desktop = (window as unknown as { desktop?: { printPdf?: (html: string, w: number, h: number, name: string) => Promise<boolean> } }).desktop;
  if (desktop?.printPdf) return (await desktop.printPdf(html, 210, 297, `${file}.pdf`)) ? "pdf" : "cancel";
  const win = window.open("", "_blank");
  if (!win) return download(`${file}.html`, html, "text/html"), "html";
  win.document.write(html);
  win.document.close();
  setTimeout(() => win.print(), 400);
  return "print";
}
