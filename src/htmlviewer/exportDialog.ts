// 「HTML ビューアとして書き出す」(export-html): options dialog and the export itself.
// Loaded on demand; the viewer runtime comes from the build (virtual:htmlviewer-runtime).
import runtime from "virtual:htmlviewer-runtime";
import type { App } from "../app";
import { download, h, modal, toast } from "../ui/dom";
import { collectDocument } from "./collect";
import { buildHtml, filterDoc, sealDocument, type HvOptions } from "./payload";

/** Builds the .html text (no dialog): used by the dialog and the e2e hook. */
export async function exportHtml(app: App, o: HvOptions): Promise<string> {
  const { doc, bin } = await collectDocument(app, o);
  const filtered = filterDoc(doc, o);
  const { meta, data } = await sealDocument(filtered, bin, o.password);
  return buildHtml(runtime.code, meta, data);
}

export const runtimeSize = () => ({ raw: runtime.rawBytes, compressed: runtime.gzBytes, embedded: runtime.code.length });

const docTitle = (app: App) => (app.env === "assembly" || (app.env === "drawing" && app.drawing.source === "assembly") ? app.asm.doc.name : app.store.doc.name) || "モデル";
const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, "_").trim() || "model";

export function openExportHtml(app: App) {
  const field = (label: string, input: HTMLElement, note?: string) => h("label", { class: "field" }, h("span", {}, label), input, note ? h("small", { class: "hint", style: "display:block;color:var(--muted,#667);margin-top:2px" }, note) : null);
  const text = (name: string, value = "", type = "text") => h("input", { class: "field-input", name, value, type }) as HTMLInputElement;
  const check = (name: string, label: string, on = true) => {
    const i = h("input", { type: "checkbox", name }) as HTMLInputElement;
    i.checked = on;
    return { i, el: h("label", { class: "field-check", style: "display:flex;gap:6px;align-items:center;margin:3px 0" }, i, label) };
  };
  const title = text("title", docTitle(app));
  const author = text("author", app.store.doc.iprops?.["作成者"] ?? "");
  const notes = h("textarea", { class: "field-input", name: "notes", rows: "2" }) as HTMLTextAreaElement;
  const cDraw = check("drawings", "図面 (シートを SVG で埋め込み)");
  const cPmi = check("pmi", "PMI (3D 注記)");
  const cMk = check("markup", "マークアップ");
  const cNotes = check("notes", "測定注記");
  const cMeas = check("measure", "閲覧者の測定を許可する");
  const pw = text("password", "", "password");
  const pw2 = text("password2", "", "password");
  const exp = text("expires", "", "date");
  const err = h("div", { class: "hv-export-err", style: "color:#d32f2f;min-height:1.2em" });
  const body = h(
    "div",
    { class: "hv-export" },
    field("タイトル", title),
    field("作成者", author),
    field("メモ", notes),
    h("div", { style: "margin:6px 0" }, h("b", {}, "含める内容"), cDraw.el, cPmi.el, cMk.el, cNotes.el),
    h("div", { style: "margin:6px 0" }, h("b", {}, "制限"), cMeas.el),
    field("パスワード (空欄 = なし)", pw, "データ全体を AES-256 (PBKDF2-SHA256) で暗号化します。パスワードを忘れると開けません。"),
    field("パスワード (確認)", pw2),
    field("有効期限 (空欄 = なし)", exp, "閲覧者のパソコンの時計で判定します。時計を戻すと開けるため、厳密な制限ではありません。"),
    err,
  );
  modal({
    title: "HTML ビューアとして書き出す",
    icon: "export",
    width: 460,
    body,
    buttons: [
      {
        label: "書き出す",
        primary: true,
        onClick: async () => {
          if (pw.value !== pw2.value) return void (err.textContent = "パスワードが一致しません"), false;
          const o: HvOptions = { title: title.value.trim() || docTitle(app), author: author.value.trim(), notes: notes.value.trim(), drawings: cDraw.i.checked, pmi: cPmi.i.checked, markup: cMk.i.checked, measureNotes: cNotes.i.checked, allowMeasure: cMeas.i.checked, password: pw.value, expires: exp.value };
          err.textContent = "書き出しています…";
          try {
            const html = await exportHtml(app, o);
            download(`${safeName(o.title)}.html`, html, "text/html");
            toast(`HTML ビューアを書き出しました (${(html.length / 1024).toFixed(0)} KB)`, "ok");
          } catch (e) {
            err.textContent = `書き出せませんでした: ${(e as Error).message}`;
            return false;
          }
          return true;
        },
      },
      { label: "キャンセル" },
    ],
  });
}
