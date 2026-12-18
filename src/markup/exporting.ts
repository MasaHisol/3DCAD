// Markup export: CSV and the PDF review report (one screenshot per item in its saved view).

import type { App } from "../app";
import { download, toast } from "../ui/dom";
import type { MarkupLayer } from "./layer";

const layer = (app: App): MarkupLayer => app.markup;

/** CSV of the current document's markup (download). */
export function exportMarkupCsv(app: App) {
  void import("./report").then(({ markupCsv }) => download(`${docName(app)}_指摘.csv`, "\ufeff" + markupCsv(layer(app).items()), "text/csv"));
}

export function docName(app: App) {
  return app.env === "assembly" ? app.asm.doc.name : app.store.doc.name;
}

/** Report HTML with one screenshot per item (its saved view, markup drawn on top). */
export async function markupReport(app: App): Promise<string> {
  const { markupReportHtml } = await import("./report");
  const L = layer(app);
  const items = L.items();
  const keep = { ...app.vp.view, target: app.vp.view.target.clone(), quat: app.vp.view.quat.clone() };
  const hl = L.highlight;
  const images: Record<string, string> = {};
  for (const it of items) {
    L.goTo(it.id, false);
    images[it.id] = await composite(app.vp.capture(1), L.svgFor([it]));
  }
  app.vp.view = keep;
  app.vp.updateCamera();
  L.highlight = hl;
  L.draw();
  return markupReportHtml(docName(app), items, images);
}

async function composite(png: string, svg: string): Promise<string> {
  const load = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
  try {
    const [a, b] = await Promise.all([load(png), load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`)]);
    const c = document.createElement("canvas");
    c.width = b.width;
    c.height = b.height;
    const g = c.getContext("2d")!;
    g.drawImage(a, 0, 0, c.width, c.height);
    g.drawImage(b, 0, 0);
    return c.toDataURL("image/jpeg", 0.85);
  } catch {
    return png;
  }
}

/** PDF report (desktop: saved as PDF; browser: print dialog). */
export async function exportMarkupPdf(app: App) {
  if (!layer(app).items().length) return void toast("指摘がありません", "warn");
  const { printReport } = await import("./report");
  const r = await printReport(await markupReport(app), `${docName(app)}_指摘レポート`, download);
  if (r === "pdf") toast("指摘レポートを保存しました", "ok");
}

