// Viewer smoothness benchmark (段階 3 閲覧 UX): in the viewer mode (?viewer=1) opens a STEP and a
// mid / large generated assembly and measures time to first visible model / to interactive,
// main-thread long tasks (> 50 ms) during open / orbit / select / section / measure,
// orbit / zoom / pan frame times (p50 / p95), pick latency and heap after repeated open / close.
//   npm run build && node scripts/bench-viewer-ux.mjs [--json=out.json] [--large=0]
// CHROMIUM_PATH: Chromium binary, BENCH_PORT: preview port (default 4996).
import { writeFileSync } from "node:fs";
import { startViewer, fixtureB64, makeAssembly, openTimed, measureFrames, orbitDrag, wheelZoom, panDrag, pickLatency, heapMB, canvasCenter } from "./lib-viewer-ux.mjs";

const arg = (n, d) => process.argv.find((x) => x.startsWith(`--${n}=`))?.split("=")[1] ?? d;
const LARGE = arg("large", "1") !== "0";
const { page, errors, close } = await startViewer(+(process.env.BENCH_PORT || 4996));
const res = {};
try {
  res.step = await openTimed(page, "assembly-colors.step", 0, fixtureB64("assembly-colors.step"));
  {
    const c = await canvasCenter(page);
    res.stepMeasure = await measureFrames(page, async () => {
      await page.click('[data-cmd="measure"]');
      for (let i = 0; i < 20; i++) await page.mouse.move(c.x - 100 + i * 10, c.y + 10);
      await page.keyboard.press("Escape");
    });
  }
  await makeAssembly(page, "mid", 30, 120);
  if (LARGE) await makeAssembly(page, "large", 200, 1000);
  res.midOpen = await openTimed(page, "mid", 150);
  await page.waitForTimeout(800);
  res.midOrbit = await measureFrames(page, () => orbitDrag(page, 60));
  res.midZoom = await measureFrames(page, () => wheelZoom(page, 24));
  res.midPan = await measureFrames(page, () => panDrag(page, 40));
  res.midPickMs = await pickLatency(page);
  const c = await canvasCenter(page);
  res.midHover = await measureFrames(page, async () => {
    for (let i = 0; i < 40; i++) await page.mouse.move(c.x - 200 + i * 10, c.y + Math.sin(i) * 40);
  });
  res.midSelect = await measureFrames(page, async () => {
    for (let i = 0; i < 6; i++) await page.mouse.click(c.x - 120 + i * 40, c.y);
  });
  res.midSection = await measureFrames(page, async () => {
    await page.evaluate(() => window.cad.toggleSectionView());
    await page.waitForTimeout(600);
    await page.evaluate(() => window.cad.toggleSectionView());
    await page.waitForTimeout(300);
  });
  if (LARGE) {
    res.largeOpen = await openTimed(page, "large", 1200);
    await page.waitForTimeout(800);
    res.largeOrbit = await measureFrames(page, () => orbitDrag(page, 40));
    res.largePickMs = await pickLatency(page);
  }
  const h0 = await heapMB(page);
  for (let i = 0; i < 4; i++) await openTimed(page, "mid", 150);
  res.heapMB = { before: h0, afterRepeatedOpen: await heapMB(page) };
} finally {
  res.pageErrors = errors.length;
  await close();
}
const rows = {};
for (const [k, v] of Object.entries(res)) rows[k] = typeof v === "object" ? JSON.stringify(v) : v;
console.table(rows);
const out = arg("json", "");
if (out) writeFileSync(out, JSON.stringify(res, null, 2));
