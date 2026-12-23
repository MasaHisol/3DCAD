// Rasterising 2D pages (vector DXF pages, SVG sheets of the app's drawings) and the SVG document.
import type { Doc2D, Page2D } from "./model";

const MAX_SIDE = 8192;

/** Draws a vector page into `ctx` (already transformed to page units). */
export function drawVector(ctx: CanvasRenderingContext2D, page: Page2D, pxPerUnit: number, color = "#111") {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1 / pxPerUnit;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (const pl of page.paths ?? []) {
    if (pl.length < 2) continue;
    ctx.moveTo(pl[0][0], pl[0][1]);
    for (let i = 1; i < pl.length; i++) ctx.lineTo(pl[i][0], pl[i][1]);
  }
  ctx.stroke();
  ctx.fillStyle = color;
  for (const t of page.texts ?? []) {
    if (t.h * pxPerUnit < 2) continue;
    ctx.font = `${t.h}px sans-serif`;
    ctx.fillText(t.text, t.x, t.y);
  }
}

/** The page as an image at `pxPerUnit` (white background). */
export async function rasterize(page: Page2D, pxPerUnit: number): Promise<HTMLCanvasElement> {
  if (page.render) return page.render(pxPerUnit);
  const s = Math.min(pxPerUnit, MAX_SIDE / Math.max(page.width, page.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(page.width * s));
  c.height = Math.max(1, Math.ceil(page.height * s));
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.setTransform(s, 0, 0, s, 0, 0);
  drawVector(ctx, page, s);
  return c;
}

/** Sheets of the app's drawing (SVG strings in mm) as a 2D document. */
export function svgDoc(name: string, sheets: { name: string; svg: string }[]): Doc2D {
  const pages = sheets.map((sh): Page2D => {
    const vb = /viewBox="([\d.\s-]+)"/.exec(sh.svg)?.[1]?.trim().split(/\s+/).map(Number) ?? [0, 0, 420, 297];
    const [w, h] = [vb[2], vb[3]];
    let img: Promise<HTMLImageElement> | null = null;
    const load = () =>
      (img ??= new Promise<HTMLImageElement>((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => rej(new Error("図面を描画できません"));
        im.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sh.svg)}`;
      }));
    return {
      width: w,
      height: h,
      render: async (pxPerUnit) => {
        const s = Math.min(pxPerUnit, MAX_SIDE / Math.max(w, h));
        const im = await load();
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.ceil(w * s));
        c.height = Math.max(1, Math.ceil(h * s));
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(im, 0, 0, c.width, c.height);
        return c;
      },
    };
  });
  return { name, kind: "svg", pageCount: pages.length, page: async (i) => pages[i], mmPerUnit: 1, unitLabel: "mm" };
}
