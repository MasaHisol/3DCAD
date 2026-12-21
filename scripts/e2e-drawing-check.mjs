// End-to-end: stage 4 「図面の自動作成」「JIS・ISO の自動チェック」「検図ドリル」.
// Auto-draws representative sample parts (bracket, hex nut) and checks that the
// checker finds no missing dimension; injects one error of every category and
// checks the result panel (click → selection); scores a 検図ドリル problem.
//   npm run build && node scripts/e2e-drawing-check.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 5024);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = () => page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 120000 });
const CATS = ["linetype", "duplicate", "missing", "tolerance", "title", "overlap"];

/** Opens the drawing of the current part, runs 図面の自動作成 and 検図; returns the counts per category. */
async function autoDrawAndCheck(label) {
  await page.evaluate(() => window.cad.openDrawingEnv());
  await page.waitForFunction(() => window.cad.env === "drawing" && document.querySelectorAll(".dw-stage .dview").length >= 4, null, { timeout: 90000 });
  await settle();
  await page.evaluate(() => document.querySelectorAll(".toast").forEach((t) => t.remove()));
  await page.locator('[data-cmd="dw-autodraw"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll(".toast")].some((t) => t.textContent.includes("図面を自動作成しました")), null, { timeout: 120000 });
  const info = await page.evaluate(() => {
    const sh = window.cad.drawing.doc.sheets[window.cad.drawing.activeSheet];
    return { views: sh.views.map((v) => v.kind), dims: sh.annos.filter((a) => a.type === "dim").length, scale: sh.views.find((v) => v.kind === "base").scale };
  });
  await page.locator('[data-cmd="dw-check"]').click();
  await page.waitForSelector("#dw-check-panel .dw-check-chip");
  const counts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#dw-check-panel .dw-check-chip")].map((c) => [c.dataset.cat, Number(c.textContent.match(/(\d+)$/)[1])])));
  const missing = await page.evaluate(() => [...document.querySelectorAll('#dw-check-panel .dw-check-item[data-cat="missing"]')].map((e) => e.textContent));
  check(`auto draw: ${label} — views, dimensions, no missing dimensions`, info.views.length >= 4 && info.dims >= 3 && counts.missing === 0 && counts.duplicate === 0, `${JSON.stringify(info)} ${JSON.stringify(counts)} ${missing.join(" | ")}`);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/autodraw-${label}.png` });
  return info;
}

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, { timeout: 120000 });
  await page.mouse.click(5, 5);

  // 1) sample bracket (holes → section view)
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await settle();
  const bracket = await autoDrawAndCheck("bracket");
  check("auto draw: section view for internal features", bracket.views.includes("section"), JSON.stringify(bracket.views));

  // 2) injected errors: every category is detected, clicking a finding selects it
  await page.evaluate(() => {
    const d = window.cad.drawing;
    const si = d.activeSheet;
    // an orthographic view showing a hole
    const base = d.doc.sheets[si].views.find((v) => v.kind !== "section" && v.label !== "等角図" && d.geom.get(v.id)?.visible.some((q) => q.t === "circle"));
    const g = d.geom.get(base.id);
    const c = g.visible.find((q) => q.t === "circle");
    const [x0, y0, x1] = g.bounds;
    d.store.mutate("inject", (doc) => {
      const sh = doc.drawing.sheets[si];
      sh.annos = [
        { id: "e-w1", type: "dim", view: base.id, kind: "horizontal", refs: [{ kind: "point", p: [x0, y0] }, { kind: "point", p: [x1, y0] }], pos: [(x0 + x1) / 2, y0 - 20] },
        { id: "e-w2", type: "dim", view: base.id, kind: "horizontal", refs: [{ kind: "point", p: [x0, y0] }, { kind: "point", p: [x1, y0] }], pos: [(x0 + x1) / 2, y0 - 20] },
        { id: "e-dia", type: "dim", view: base.id, kind: "diameter", refs: [{ kind: "circle", p: c.c, r: c.r }], pos: [c.c[0] + c.r + 6, c.c[1] + c.r + 6] },
        { id: "e-cl", type: "centerline", view: base.id, a: [x0, y0], b: [x1, y0], lineType: "solid" },
      ];
      doc.drawing.title.material = "";
    });
    d.render();
  });
  await page.locator("#dw-check-panel .dw-check-head .btn").click();
  await page.waitForFunction(() => document.querySelectorAll("#dw-check-panel .dw-check-item").length > 0);
  const det = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("#dw-check-panel .dw-check-chip")].map((c) => [c.dataset.cat, Number(c.textContent.match(/(\d+)$/)[1])])));
  check("check: injected errors — all six categories detected", CATS.every((c) => det[c] > 0), JSON.stringify(det));
  await page.locator('#dw-check-panel .dw-check-item[data-cat="linetype"]').first().click();
  await page.waitForFunction(() => document.querySelector('.dw-stage .anno.sel[data-id="e-cl"]'));
  await page.locator('#dw-check-panel .dw-check-item[data-cat="title"]').first().click();
  await page.waitForFunction(() => document.querySelector(".dw-stage .title-block.sel"));
  check("check: clicking a finding selects it on the sheet", true);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/drawing-check.png` });
  await page.locator("#dw-check-panel .fp-close").click();
  await page.evaluate(() => window.cad.leaveDrawingEnv());

  // 3) library hex nut (thread, cylinder)
  await page.locator(".rb-tab", { hasText: "管理" }).click();
  await page.locator('[data-cmd="library"]').click();
  await page.locator(".lib-item", { hasText: "六角ナット" }).click();
  await page.locator(".lib-detail select").first().selectOption("M10");
  await page.locator(".modal-foot .btn", { hasText: "パーツとして開く" }).click();
  const discard = page.locator(".modal-foot .btn", { hasText: "破棄して続行" });
  await discard.waitFor({ timeout: 5000 }).then(() => discard.click()).catch(() => {});
  await page.waitForFunction(() => window.cad.store.doc.name.includes("M10") && window.cad.bodies.length > 0, null, { timeout: 60000 });
  await settle();
  await autoDrawAndCheck("nut");
  await page.locator("#dw-check-panel .fp-close").click();

  // 4) 検図ドリル in the learning center
  await page.locator(".tb-learn").click();
  await page.locator(".ln-tab", { hasText: "検図ドリル" }).click();
  await page.locator('[data-drill="drill-1"] .btn', { hasText: "挑戦" }).click();
  await page.waitForSelector(".ln-drill-sheet svg");
  // drill 1 seeds: solid centre line, width dimensioned twice, empty material
  for (const sel of ['[data-id="cl"]', '[data-id="dW2"]', ".title-block"])
    await page.evaluate((s) => document.querySelector(`.ln-drill-sheet ${s}`).dispatchEvent(new MouseEvent("click", { bubbles: true })), sel);
  const marked = await page.locator(".ln-drill-status").innerText();
  await page.locator(".ln-drill-grade").click();
  await page.waitForSelector(".ln-drill-score");
  const score = await page.locator(".ln-drill-score").innerText();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("3dcad.learn.v1") || "{}").drills?.["drill-1"]);
  check("drill: scored in the learning center", /^100 点/.test(score) && saved === 100, `${marked} → ${score.replace(/\s+/g, " ")} saved=${saved}`);
  // a wrong answer scores lower
  await page.locator(".ln-drill .btn", { hasText: "やり直す" }).click();
  await page.evaluate(() => document.querySelector('.ln-drill-sheet [data-id="dW"]').dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await page.locator(".ln-drill-grade").click();
  const low = await page.locator(".ln-drill-score").innerText();
  check("drill: wrong mark scores 0", /^0 点/.test(low), low.replace(/\s+/g, " "));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: `${process.env.E2E_SHOTS}/drill.png` });

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} check(s) failed` : "all drawing-check e2e checks passed");
process.exit(failed ? 1 : 0);
