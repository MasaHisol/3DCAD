// End-to-end: stage 4 「DWG・PDF 図面の表示」「図面の比較」.
// Opens a sample PDF (pdf.js) and DXF in the 2D viewer, zooms with the wheel, fits, measures with
// real mouse clicks (paper scale, drawing scale, calibration, DXF snapping), compares two PDF
// revisions, and compares a recorded version of the app's drawing with a changed model
// (changed shape + changed dimension value).
//   npm run build && node scripts/e2e-drawing-2d.mjs
import { preview } from "vite";
import { chromium } from "playwright";
import { readFile } from "node:fs/promises";

const port = Number(process.env.E2E_PORT || 5031);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const requests = [];
page.on("request", (r) => requests.push(r.url()));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const fixture = async (n) => [...(await readFile(new URL(`../tests/fixtures/${n}`, import.meta.url)))];
const state = () => page.evaluate(() => window.cadDrawing2d?.state());
/** Waits until the page is drawn (no pending raster) and the canvas shows ink. */
const drawn = () =>
  page.waitForFunction(
    () => {
      const s = window.cadDrawing2d?.state();
      if (!s || s.rendering) return false;
      const c = document.querySelector(".v2d-canvas");
      const g = c.getContext("2d");
      const d = g.getImageData(0, 0, c.width, c.height).data;
      let ink = 0;
      for (let i = 0; i < d.length; i += 16) if (d[i] < 100 && d[i + 1] < 100 && d[i + 2] < 100 && d[i + 3] > 200) ink++;
      return ink > 30;
    },
    null,
    { timeout: 60000 },
  );
const client = (x, y) => page.evaluate(([x, y]) => window.cadDrawing2d.client(x, y), [x, y]);
const clickAt = async (x, y) => {
  const [cx, cy] = await client(x, y);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.up();
};
const lastMeasure = async (n) => {
  await page.waitForFunction((n) => window.cadDrawing2d.state().measures.length >= n, n, { timeout: 10000 });
  return (await state()).measures.at(-1);
};

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, { timeout: 120000 });
  await page.mouse.click(5, 5);
  check("pdf.js not loaded at start-up", !requests.some((u) => /pdf\.worker|\/pdf-[\w-]+\.js/.test(u)));

  // ---------------------------------------------------------------- PDF ---
  const pdfA = await fixture("drawing-a.pdf");
  await page.evaluate((b) => window.cad.openOrImport(new File([new Uint8Array(b)], "drawing-a.pdf")), pdfA);
  await page.waitForFunction(() => window.cadDrawing2d?.state()?.kind === "pdf", null, { timeout: 60000 });
  await drawn();
  let s = await state();
  check("PDF opens in the 2D viewer", s.pageCount === 1 && Math.abs(s.width - 841.89) < 0.1, JSON.stringify({ w: s.width, h: s.height }));
  check("pdf.js worker loaded locally", requests.some((u) => u.startsWith(`http://localhost:${port}/`) && /pdf\.worker/.test(u)) && !requests.some((u) => /cdn|unpkg|jsdelivr/.test(u)));
  const fitZoom = s.zoom;
  // wheel zoom at the canvas centre
  const cx = s.canvas.left + s.canvas.width / 2, cy = s.canvas.top + s.canvas.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -600);
  await page.waitForFunction((z) => window.cadDrawing2d.state().zoom > z * 1.5, fitZoom, { timeout: 10000 });
  await drawn();
  s = await state();
  check("wheel zoom", s.zoom > fitZoom * 1.5, `${fitZoom.toFixed(3)} → ${s.zoom.toFixed(3)}`);
  await page.click('[data-v2d="fit"]');
  await page.waitForFunction((z) => window.cadDrawing2d.state().zoom < z * 1.5, fitZoom, { timeout: 10000 }).catch(() => null);
  s = await state();
  check("fit", Math.abs(s.zoom - fitZoom) < 1e-3 * fitZoom, `${s.zoom} vs ${fitZoom}`);
  // measure the 100 mm reference line (PDF y = 100 mm from the bottom → page y = 110 mm)
  const k = 72 / 25.4;
  await page.click('[data-v2d="measure"]');
  await clickAt(20 * k, 110 * k);
  await clickAt(120 * k, 110 * k);
  let m = await lastMeasure(1);
  check("PDF measure (paper mm)", Math.abs(m - 100) < 1, `${m.toFixed(2)} mm`);
  // calibration: the same segment is a known 200 mm → scale 1:2
  const cal = page.evaluate(() => window.cadDrawing2d.calibrate(200));
  await clickAt(20 * k, 110 * k);
  await clickAt(120 * k, 110 * k);
  const scale = await cal;
  check("calibration from a known dimension", Math.abs(scale - 2) < 0.03, `scale=${scale.toFixed(3)}`);
  await page.click('[data-v2d="measure"]');
  await clickAt(20 * k, 145 * k);
  await clickAt(70 * k, 145 * k);
  m = await lastMeasure(1);
  check("measure after calibration", Math.abs(m - 100) < 2, `${m.toFixed(2)} mm (50 mm on paper × 2)`);

  // ------------------------------------------------------- PDF compare ---
  const pdfB = await fixture("drawing-b.pdf");
  const cmp = await page.evaluate((b) => window.cadDrawing2d.compareWith("drawing-b.pdf", new Uint8Array(b)), pdfB);
  check("PDF compare: added + removed geometry", cmp && cmp.added > 50 && cmp.removed > 50 && cmp.regions >= 1, JSON.stringify(cmp));
  check("compare panel shown", (await page.locator("#v2d-compare").count()) === 1);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/drawing2d-compare.png` });

  // ---------------------------------------------------------------- DXF ---
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.cadDrawing2d.close());
  const dxf = await fixture("drawing.dxf");
  await page.evaluate((b) => window.cadDrawing2d.open("drawing.dxf", new Uint8Array(b)), dxf);
  await page.waitForFunction(() => window.cadDrawing2d.state()?.kind === "dxf", null, { timeout: 30000 });
  await drawn();
  s = await state();
  // DXF origin: page = (x - x0, y1 - y) with a 5 % margin (5 units) around the drawing's bounds
  const P = (x, y) => [x + 5, s.height - 5 - y];
  await page.mouse.move(s.canvas.left + s.canvas.width / 2, s.canvas.top + s.canvas.height / 2);
  await page.mouse.wheel(0, -300);
  await page.waitForFunction((z) => window.cadDrawing2d.state().zoom > z * 1.2, s.zoom, { timeout: 10000 });
  await page.click('[data-v2d="fit"]');
  await page.click('[data-v2d="measure"]');
  // slightly off the corners: snapping lands exactly on the end points
  const a = P(0, 0), b = P(100, 0);
  await clickAt(a[0] + 0.3, a[1] - 0.2);
  await clickAt(b[0] - 0.3, b[1] + 0.2);
  m = await lastMeasure(1);
  check("DXF open + zoom + measure with snapping", Math.abs(m - 100) < 1e-6, `${m} mm`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/drawing2d-dxf.png` });
  await page.evaluate(() => window.cadDrawing2d.close());

  // ---------------------------------------- app drawing: version compare ---
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await page.evaluate(() => window.cad.openDrawingEnv());
  await page.waitForFunction(() => window.cad.env === "drawing" && document.querySelectorAll(".dw-stage .dview").length >= 4, null, { timeout: 60000 });
  await page.waitForFunction(() => window.cad.store.doc.drawing.sheets[0].annos.some((a) => a.type === "dim"), null, { timeout: 60000 });
  await page.click('[data-cmd="dw-version"]');
  await page.waitForFunction(() => (window.cad.store.doc.drawing.versions ?? []).length === 1, null, { timeout: 60000 });
  check("drawing version recorded", true);
  // change the model (plate width 80 → 110) and one dimension's tolerance
  await page.evaluate(() => window.cad.leaveDrawingEnv());
  await page.evaluate(() => window.cad.store.mutate("幅", (d) => (d.params.find((p) => p.name === "幅").expr = "110")));
  await page.waitForFunction(() => window.cad.bodies.length > 0 && Math.abs(window.cad.bodies[0].bbox[1][0] - window.cad.bodies[0].bbox[0][0] - 110) < 0.5, null, { timeout: 60000 });
  await page.evaluate(() => window.cad.openDrawingEnv());
  await page.waitForFunction(() => window.cad.env === "drawing" && document.querySelectorAll(".dw-stage .dview").length >= 4, null, { timeout: 60000 });
  const vid = await page.evaluate(() => window.cad.store.doc.drawing.versions[0].id);
  const vc = await page.evaluate((id) => window.cadDrawing2d.compareVersion(id), vid);
  s = await state();
  const dimChanges = (s.compare?.annos ?? []).filter((c) => c.label === "寸法" && c.change === "changed" && c.valueBefore !== c.valueAfter);
  check("app drawing compare: changed shape", vc && vc.added > 50 && vc.removed > 50 && vc.regions >= 1, JSON.stringify(vc));
  check("app drawing compare: changed dimension value", dimChanges.some((c) => Math.abs(c.valueBefore - 80) < 0.01 && Math.abs(c.valueAfter - 110) < 0.01), JSON.stringify(dimChanges.map((c) => [c.valueBefore, c.valueAfter])));
  check("dimension change listed in the panel", (await page.locator("#v2d-compare tr.v2d-changed").count()) >= 1);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/drawing2d-version.png` });

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  server.httpServer.close();
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
