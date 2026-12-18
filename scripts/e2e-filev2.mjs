// End-to-end test of file format v2 (R4): save / reopen a part and an assembly as v2
// archives, open an old v1 (JSON) file, and the cached-mesh path (the model is shown
// from the file before the kernel rebuild finishes).
//   npm run build && node scripts/e2e-filev2.mjs
// CHROMIUM_PATH: Chromium binary, E2E_PORT: preview port (default 4991).
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4991);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
let failed = 0;
const errors = [];
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
// a fresh context per page: no autosave recovery or IndexedDB caches carried over
const open = async () => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => window.cad);
  return page;
};
/** Saves through the app (Ctrl+S path) and returns the downloaded bytes as base64. */
// (headless Chromium does not report the suggested file name: the caller names the file)
const saveBytes = async (page, name) => {
  const [dl] = await Promise.all([page.waitForEvent("download"), page.evaluate(() => window.cad.save())]);
  return { name, b64: readFileSync(await dl.path()).toString("base64") };
};
/** Opens bytes as a file; reports whether the model was on screen when the open call returned. */
const openBytes = (page, { name, b64 }) =>
  page.evaluate(
    async ([name, b64]) => {
      const cad = window.cad;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      await cad.openOrImport(new File([bytes], name));
      return { preview: cad.cachedPreview, shown: cad.bodies.length, lastOpen: cad.lastOpen };
    },
    [name, b64],
  );

try {
  // ---------------------------------------------------------------- part ---
  let page = await open();
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await page.evaluate(() => window.cad.docEntries.set("markup/e2e.json", { note: "マークアップ" }));
  const before = await page.evaluate(() => ({ doc: JSON.stringify(window.cad.store.doc), faces: window.cad.bodies.reduce((s, b) => s + b.faces.length, 0) }));
  const part = await saveBytes(page, "e2e.3dcp");
  const head = Buffer.from(part.b64, "base64");
  check("part saved as a v2 archive (zip)", head[0] === 0x50 && head[1] === 0x4b, part.name);

  page = await open();
  await page.waitForTimeout(300);
  const r = await openBytes(page, part);
  check("cached meshes shown before the kernel rebuild", r.preview === true && r.shown > 0, JSON.stringify(r));
  check("v2 open reported", r.lastOpen?.version === 2 && r.lastOpen.cachedMeshes === 1 && r.lastOpen.problems.length === 0);
  await page.waitForFunction(() => !window.cad.cachedPreview, null, { timeout: 60000 });
  const after = await page.evaluate(() => ({ doc: JSON.stringify(window.cad.store.doc), faces: window.cad.bodies.reduce((s, b) => s + b.faces.length, 0), markup: window.cad.docEntries.getJSON("markup/e2e.json") }));
  check("reopened part equals the saved one", after.doc === before.doc);
  check("kernel rebuild replaced the preview with the same model", after.faces === before.faces && after.faces > 0, `${before.faces} faces`);
  check("markup/ entries preserved", after.markup?.note === "マークアップ");

  // ------------------------------------------------------------ v1 part ---
  const v1 = { name: "old.3dcp", b64: Buffer.from(before.doc).toString("base64") };
  const o = await openBytes(page, v1);
  await page.waitForFunction(() => window.cad.bodies.length > 0 && !window.cad.cachedPreview, null, { timeout: 60000 });
  const v1doc = await page.evaluate(() => JSON.stringify(window.cad.store.doc));
  check("old v1 JSON file opens", o.lastOpen?.version === 1 && v1doc === before.doc);
  const resaved = await saveBytes(page, "old.3dcp");
  check("v1 file is saved back as v2", Buffer.from(resaved.b64, "base64")[0] === 0x50);

  // ------------------------------------------------------------ assembly ---
  await page.evaluate(() => window.cad.loadSampleAssembly());
  await page.waitForFunction(() => window.cad.asm.parts.size === 2 && !window.cad.asm.loading, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  const asmBefore = await page.evaluate(() => JSON.stringify(window.cad.asm.doc));
  const asm = await saveBytes(page, "e2e.3dca");
  check("assembly saved as a v2 archive", Buffer.from(asm.b64, "base64")[0] === 0x50, asm.name);
  page = await open();
  const ar = await openBytes(page, asm);
  await page.waitForFunction(() => window.cad.asm.parts.size === 2 && !window.cad.asm.loading, null, { timeout: 60000 });
  const asmAfter = await page.evaluate(() => ({ doc: JSON.stringify(window.cad.asm.doc), pooled: window.cad.asm.lastBuild?.pooled, bodies: window.cad.asm.bodyMap.length }));
  check("reopened assembly equals the saved one", asmAfter.doc === asmBefore, `bodies ${asmAfter.bodies}`);
  check("assembly part meshes came from the file", ar.lastOpen?.cachedMeshes === 2 && asmAfter.pooled === 0, JSON.stringify(ar.lastOpen));
  const old = await openBytes(page, { name: "old.3dca", b64: Buffer.from(asmBefore).toString("base64") });
  check("old v1 assembly opens", old.lastOpen?.version === 1);

  // ------------------------------------------------------ damaged file ---
  const bad = Buffer.from(part.b64, "base64").subarray(0, Math.floor(head.length * 0.9));
  const dr = await openBytes(page, { name: "cut.3dcp", b64: bad.toString("base64") });
  check("truncated archive: document opened, problems reported", dr.lastOpen?.problems.length > 0 && (await page.evaluate(() => window.cad.store.doc.features.length)) > 0, JSON.stringify(dr.lastOpen?.problems));

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} check(s) failed` : "all file v2 checks passed");
process.exit(failed ? 1 : 0);
