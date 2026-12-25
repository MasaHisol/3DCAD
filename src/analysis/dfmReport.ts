// 段階 7 DFM: report export (CSV for spreadsheets, printable HTML with an optional view image).

import { DFM_CATEGORY_LABELS, DFM_SEVERITY_LABELS, type DfmIssue } from "./dfm";

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
const q = (s: string | number | undefined) => {
  const t = s === undefined ? "" : String(s);
  return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export function dfmCsv(issues: DfmIssue[]): string {
  const head = ["No", "区分", "重要度", "ルール", "内容", "対策", "値", "基準", "面"];
  const rows = issues.map((i, k) => [k + 1, DFM_CATEGORY_LABELS[i.category], DFM_SEVERITY_LABELS[i.severity], i.title, i.message, i.fix, i.value === undefined ? "" : +i.value.toFixed(3), i.limit ?? "", i.faces.map((f) => `${f.body + 1}:${f.face + 1}`).join(" ")]);
  return "\ufeff" + [head, ...rows].map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

export function dfmHtml(title: string, issues: DfmIssue[], image?: string): string {
  const date = new Date().toLocaleString("ja-JP");
  const count = (s: DfmIssue["severity"]) => issues.filter((i) => i.severity === s).length;
  const rows = issues
    .map((i, k) => `<tr class="${i.severity}"><td>${k + 1}</td><td>${esc(DFM_CATEGORY_LABELS[i.category])}</td><td class="sev">${esc(DFM_SEVERITY_LABELS[i.severity])}</td><td>${esc(i.title)}</td><td>${esc(i.message)}</td><td>${esc(i.fix)}</td></tr>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font-family:system-ui,"Hiragino Sans","Yu Gothic",sans-serif;margin:24px;color:#222}
h1{font-size:20px}table{border-collapse:collapse;width:100%;font-size:13px}
td,th{border:1px solid #ccc;padding:4px 6px;vertical-align:top;text-align:left}th{background:#f0f2f5}
tr.error .sev{color:#c62828;font-weight:600}tr.warning .sev{color:#b26a00;font-weight:600}tr.info .sev{color:#1565c0}
img{max-width:100%;border:1px solid #ddd;margin:8px 0}.sum{margin:8px 0 16px}
</style></head><body><h1>${esc(title)}</h1><p>${esc(date)}</p>
<p class="sum">エラー ${count("error")} 件 / 警告 ${count("warning")} 件 / 情報 ${count("info")} 件</p>
${image ? `<img src="${image}" alt="">` : ""}
<table><tr><th>No</th><th>区分</th><th>重要度</th><th>ルール</th><th>内容</th><th>対策</th></tr>${rows || '<tr><td colspan="6">問題は見つかりませんでした。</td></tr>'}</table>
</body></html>`;
}
