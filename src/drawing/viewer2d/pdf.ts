// PDF drawings through pdf.js (pdfjs-dist, Apache-2.0). This module is only imported when a PDF
// is opened, so pdf.js and its worker (served from the app's own assets, never a CDN) do not
// slow the start-up.
import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Doc2D, Page2D } from "./model";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

// CMaps (CJK text: Japanese drawings) and the standard fonts, bundled as local assets and
// fetched only when a PDF needs them.
const CMAPS = import.meta.glob("../../../node_modules/pdfjs-dist/cmaps/*.bcmap", { query: "?url", import: "default" }) as Record<string, () => Promise<string>>;
const FONTS = import.meta.glob("../../../node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}", { query: "?url", import: "default" }) as Record<string, () => Promise<string>>;
async function asset(table: Record<string, () => Promise<string>>, file: string): Promise<Uint8Array> {
  const key = Object.keys(table).find((k) => k.endsWith(`/${file}`));
  if (!key) throw new Error(`${file} がありません`);
  const res = await fetch(await table[key]());
  if (!res.ok) throw new Error(`${file} を読み込めません`);
  return new Uint8Array(await res.arrayBuffer());
}
class CMapFactory {
  async fetch({ name }: { name: string }) {
    return { cMapData: await asset(CMAPS, `${name}.bcmap`), isCompressed: true };
  }
}
class FontFactory {
  async fetch({ filename }: { filename: string }) {
    return asset(FONTS, filename);
  }
}

/** Largest canvas side rendered (memory / GPU limits). */
const MAX_SIDE = 8192;

export async function pdfDoc(name: string, bytes: Uint8Array): Promise<Doc2D> {
  // pdf.js transfers the buffer to its worker: give it a copy
  const task = pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false, useWorkerFetch: false, CMapReaderFactory: CMapFactory, StandardFontDataFactory: FontFactory, cMapUrl: "local/", standardFontDataUrl: "local/" });
  const doc = await task.promise;
  const pages = new Map<number, Page2D>();
  return {
    name,
    kind: "pdf",
    pageCount: doc.numPages,
    mmPerUnit: 25.4 / 72,
    unitLabel: "pt",
    async page(i: number): Promise<Page2D> {
      const cached = pages.get(i);
      if (cached) return cached;
      const p = await doc.getPage(i + 1);
      const vp = p.getViewport({ scale: 1 });
      let busy: Promise<unknown> = Promise.resolve();
      const page: Page2D = {
        width: vp.width,
        height: vp.height,
        render: (pxPerUnit: number) => {
          const s = Math.max(0.05, Math.min(pxPerUnit, MAX_SIDE / Math.max(vp.width, vp.height)));
          const run = busy.then(async () => {
            const v = p.getViewport({ scale: s });
            const c = document.createElement("canvas");
            c.width = Math.ceil(v.width);
            c.height = Math.ceil(v.height);
            const ctx = c.getContext("2d")!;
            ctx.fillStyle = "#fff";
            ctx.fillRect(0, 0, c.width, c.height);
            await p.render({ canvasContext: ctx, viewport: v }).promise;
            return c;
          });
          busy = run.catch(() => undefined);
          return run;
        },
      };
      pages.set(i, page);
      return page;
    },
    dispose: () => void task.destroy(),
  };
}
