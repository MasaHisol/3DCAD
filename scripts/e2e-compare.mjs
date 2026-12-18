// End-to-end: stage 3 — 3D の比較 (Manifold) and 写真調レンダリング (three-gpu-pathtracer).
// Part: record revision A, change 板厚 10 → 12, compare with the revision: added / removed volumes,
// deviation heatmap (max 2 mm) and probe. Assembly: move one pin and add another, compare with
// the original: structure diff. Photoreal: start, wait for samples, export an image, close.
//   npm run build && node scripts/e2e-compare.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4994);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 120000 });
  await page.waitForTimeout(300);
};
const cmd = async (id) => {
  await page.locator(".rb-tab", { hasText: "表示" }).click();
  await page.locator(`[data-cmd="${id}"]`).click();
};

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, { timeout: 120000 });
  await page.mouse.click(5, 5);
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await settle();

  // ---- revision A, then 板厚 10 → 12
  await page.evaluate(() => {
    const s = window.cad.store;
    s.mutate("改訂", (d) => {
      const snapshot = JSON.parse(JSON.stringify({ params: d.params, features: d.features, endOfPart: d.endOfPart, material: d.material }));
      (d.revisions ??= []).push({ rev: "A", date: "2026-12-18", author: "", note: "初版", snapshot });
    });
    s.mutate("寸法変更", (d) => (d.params.find((p) => p.name === "板厚").expr = "12"));
  });
  await settle();
  await cmd("compare-heatmap"); // loads the comparison module (nothing open yet: a hint)
  await page.waitForFunction(() => window.cadCompare);
  await page.evaluate(() => window.cadCompare.revision(0));
  await page.waitForFunction(() => window.cadCompare.active(), null, { timeout: 120000 });
  await settle();
  const s = await page.evaluate(() => window.cadCompare.summary());
  // the plate grows 2 mm (80 x 50 minus the Ø16 bore and 4 x Ø6.6 holes); boss and holes move up
  const dV = 2 * (80 * 50 - Math.PI * 8 * 8 - 4 * Math.PI * 3.3 * 3.3);
  const net = s.volumeB - s.volumeA;
  check("volumes change by the thicker plate", Math.abs(net - dV) < 0.012 * dV, `ΔV ${net.toFixed(1)} (theory ${dV.toFixed(1)})`);
  check("added − removed = ΔV", Math.abs(s.addedVolume - s.removedVolume - net) < 1e-3 * Math.max(1, Math.abs(net)) + 0.5, `added ${s.addedVolume.toFixed(1)} removed ${s.removedVolume.toFixed(1)}`);
  check("added volume ≥ plate slab", s.addedVolume >= 0.98 * dV && s.skipped === 0);
  check("panel shows volumes", /追加/.test(await page.locator("#compare-panel").innerText()));
  check("model hidden while comparing", await page.evaluate(() => !window.cad.vp.clipGroup.visible && !!window.cad.vp.scene.getObjectByName("compare")));
  check("ghost of A shown", await page.evaluate(() => window.cad.vp.scene.getObjectByName("compare").children.length >= 3));
  check("heatmap max deviation 2 mm", Math.abs(s.devMax - 2) < 0.02 && Math.abs(s.devMaxAbs - 2) < 0.02, `max ${s.devMax.toFixed(4)} min ${s.devMin.toFixed(4)}`);

  await cmd("compare-heatmap");
  await page.waitForFunction(() => document.querySelector("#compare-panel .cmp-legend"));
  const probe = await page.evaluate(() => window.cadCompare.probeWorld(-25, 12, 5));
  check("probe on the raised plate top ≈ +2", probe !== null && Math.abs(probe - 2) < 0.05, String(probe));
  check("legend + stats", /最大 \+2\.0/.test(await page.locator("#compare-panel").innerText()));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/compare-heatmap.png` });

  await cmd("compare-close");
  await page.waitForFunction(() => !window.cadCompare.active());
  check("close restores the model", await page.evaluate(() => window.cad.vp.clipGroup.visible && !window.cad.vp.scene.getObjectByName("compare") && !document.querySelector("#compare-panel")));

  // ---- photoreal rendering
  await cmd("photoreal");
  await page.waitForFunction(() => window.cadPhotoreal && window.cadPhotoreal.active(), null, { timeout: 60000 });
  await page.evaluate(() => window.cadPhotoreal.setSamples(4));
  await page.waitForFunction(() => window.cadPhotoreal.samples() >= 2, null, { timeout: 180000 });
  check("path tracer accumulates samples", (await page.evaluate(() => window.cadPhotoreal.samples())) >= 2);
  check("material presets listed", (await page.locator("#photoreal-panel .pr-materials select").count()) >= 1);
  await page.locator('#photoreal-panel [data-pr="env"]').selectOption("outdoor");
  const dl = page.waitForEvent("download", { timeout: 300000 });
  const url = await page.evaluate(async () => {
    window.cadPhotoreal.setSamples(2);
    window.cadPhotoreal.setResolution(1);
    return window.cadPhotoreal.exportImage();
  });
  const d = await dl;
  const dims = await page.evaluate(
    (u) =>
      new Promise((res) => {
        const im = new Image();
        im.onload = () => res([im.naturalWidth, im.naturalHeight]);
        im.src = u;
      }),
    url,
  );
  check("exported image (Full HD, non-empty)", dims[0] === 1920 && dims[1] === 1080 && url.length > 20000 && !!d, `${dims} ${Math.round(url.length / 1024)} KB`);
  await cmd("photoreal"); // toggles off
  await page.waitForTimeout(500);
  check("photoreal closes", await page.evaluate(() => !window.cadPhotoreal.active() && !document.querySelector(".photoreal-canvas")), await page.evaluate(() => String(window.cadPhotoreal.active()) + document.querySelectorAll(".photoreal-canvas").length));

  // ---- assembly structure diff
  await page.evaluate(() => window.cad.loadSampleAssembly());
  await page.waitForFunction(() => window.cad.asm.bodyMap.length >= 3 && !window.cad.asm.loading, null, { timeout: 120000 });
  await settle();
  const base = await page.evaluate(async () => {
    const a = window.cad.asm;
    await a.update();
    const before = JSON.parse(JSON.stringify(a.doc));
    a.store.mutate("e2e", (d) => {
      const c3 = d.components.find((c) => c.id === "c3");
      c3.matrix = [...c3.matrix];
      c3.matrix[12] += 10;
      d.components.push({ ...JSON.parse(JSON.stringify(c3)), id: "c4", name: "ピン:3", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 20, -80, 1] });
    });
    await a.update();
    return before;
  });
  await settle();
  await page.evaluate((doc) => window.cadCompare.withAssembly(doc), base);
  await page.waitForFunction(() => window.cadCompare.active(), null, { timeout: 120000 });
  const st = await page.evaluate(() => window.cadCompare.summary());
  const by = Object.fromEntries(st.structure.map((r) => [r.name, r.status]));
  check("structure diff", by["ブラケット:1"] === "same" && by["ピン:1"] === "same" && by["ピン:2"] === "moved" && by["ピン:3"] === "added" && st.structure.length === 4, JSON.stringify(by));
  check("assembly added volume = new pin + moved pin", st.addedVolume > 0 && st.removedVolume > 0 && Math.abs(st.volumeB - st.volumeA - (st.addedVolume - st.removedVolume)) < 1, `added ${st.addedVolume.toFixed(1)} removed ${st.removedVolume.toFixed(1)}`);
  const rows = await page.locator("#compare-panel .cmp-row").count();
  check("structure rows in the panel", rows === 4);
  await page.locator('#compare-panel .cmp-row[data-status="moved"]').click();
  check("row click highlights the component", await page.evaluate(() => window.cad.vp.scene.getObjectByName("compare").children.some((m) => m.material && m.material.color && m.material.color.getHex() === 0xffb020 && m.visible)));
  await page.evaluate(() => window.cadCompare.close());

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
if (failed) {
  console.log(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("compare e2e passed");
