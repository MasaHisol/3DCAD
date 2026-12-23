// Work-instruction document (作業手順書) of the assembly steps: a printable
// HTML page with one image and the notes per step (PDF via the print dialog).
import type { AsmStep } from "./model";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function workInstructionHtml(title: string, steps: AsmStep[], images: string[], compName: (id: string) => string, overview?: string): string {
  const date = new Date().toISOString().slice(0, 10);
  const body = steps
    .map(
      (s, i) => `<section class="step"><h2>手順 ${i + 1}: ${esc(s.name)}</h2>${images[i] ? `<img src="${images[i]}" alt="手順 ${i + 1}">` : ""}<div class="txt"><p class="parts"><b>部品:</b> ${s.comps.map((c) => esc(compName(c))).join("、") || "-"}</p>${s.note ? `<p class="note">${esc(s.note).replace(/\n/g, "<br>")}</p>` : ""}<p class="chk">□ 確認</p></div></section>`,
    )
    .join("\n");
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>${esc(title)} 作業手順書</title><style>
body{font-family:system-ui,"Noto Sans JP",sans-serif;margin:16px;color:#222}h1{font-size:20px;border-bottom:2px solid #1f6feb;padding-bottom:4px}
.meta{color:#666;font-size:12px}.step{display:flex;gap:16px;border:1px solid #ccc;border-radius:6px;padding:10px;margin:12px 0;page-break-inside:avoid}
.step h2{font-size:15px;margin:0 0 6px;width:100%}.step{flex-wrap:wrap}.step img{width:55%;max-width:560px;border:1px solid #eee}.txt{flex:1;min-width:200px;font-size:13px}
.note{white-space:normal;background:#f6f8fa;padding:6px;border-radius:4px}.chk{color:#555}.overview{max-width:70%;border:1px solid #eee}
@media print{body{margin:0}.noprint{display:none}}</style></head><body>
<h1>${esc(title)} 作業手順書</h1><p class="meta">作成日 ${date} ・ 手順 ${steps.length} ・ 3DCAD Studio</p>
<p class="noprint"><button onclick="print()">印刷 / PDF に保存</button></p>
${overview ? `<img class="overview" src="${overview}" alt="完成状態">` : ""}
${body}
</body></html>`;
}
