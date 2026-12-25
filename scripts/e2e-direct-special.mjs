// End-to-end (段階 6): direct edit on an imported STEP body (no history), draft
// analysis, and a weldment frame with its cut list.
//   npm run build && node scripts/e2e-direct-special.mjs
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4830);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.waitForTimeout(200);
  await page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 180000 });
  await page.waitForTimeout(300);
};
const volume = () => page.evaluate(async () => (await window.cad.kernel.massProps()).volume);
/** Waits until the kernel volume is near `v` (rebuilds are asynchronous). */
const waitVolume = async (v, tol = 0.05) => {
  const t0 = Date.now();
  let last = NaN;
  while (Date.now() - t0 < 180000) {
    await settle();
    last = await volume();
    if (Math.abs(last - v) < tol) return last;
    await page.waitForTimeout(300);
  }
  return last;
};
const S = (u, v) => page.evaluate(([u, v]) => window.cad.sketchToScreen(u, v), [u, v]);
const fixture = (name) => readFileSync(new URL(`../tests/fixtures/${name}`, import.meta.url)).toString("base64");

const box = 40 * 30 * 10, hole = Math.PI * 16 * 10, fillet = (4 - Math.PI) * 10;

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad);
  await page.mouse.click(5, 5);

  // ---- direct edit on an imported STEP (no feature history) ----
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await window.cad.openOrImport(new File([bytes], "plate-hole-fillet.step"));
  }, fixture("plate-hole-fillet.step"));
  const v0 = await waitVolume(box - hole - fillet);
  check("STEP imported (box with hole and fillet)", Math.abs(v0 - (box - hole - fillet)) < 0.05, `volume=${v0.toFixed(2)}`);
  check("imported body has no modelling history", await page.evaluate(() => window.cad.store.doc.features.every((f) => f.type === "import" || f.type === "sketch" || f.type === "workplane" || f.type === "workaxis" || f.type === "workpoint")));

  await page.evaluate(() => window.cad.commands.run("directEdit"));
  await page.waitForFunction(() => window.cad.command?.id === "directEdit");
  await page.evaluate(() => {
    const b = window.cad.bodies[0];
    const index = b.faces.findIndex((f) => f.type === "CYLINDRE" && f.axis && Math.abs(f.axis.radius - 4) < 1e-6);
    const r = window.cad.faceRef({ kind: "face", body: 0, index, point: b.faces[index].center });
    window.cad.command.update((x) => ((x.mode = "deleteHole"), x.faces.push(r)));
  });
  const v1 = await waitVolume(box - fillet);
  await page.keyboard.press("Enter");
  await settle();
  check("delete hole on the imported body", Math.abs(v1 - (box - fillet)) < 0.05, `volume=${v1.toFixed(2)}`);
  check("direct edit recorded as a feature", await page.evaluate(() => window.cad.store.doc.features.some((f) => f.type === "directEdit" && f.mode === "deleteHole")));

  await page.evaluate(() => window.cad.commands.run("directEdit"));
  await page.waitForFunction(() => window.cad.command?.id === "directEdit");
  await page.evaluate(() => {
    const b = window.cad.bodies[0];
    const index = b.faces.findIndex((f) => f.type === "CYLINDRE");
    const r = window.cad.faceRef({ kind: "face", body: 0, index, point: b.faces[index].center });
    window.cad.command.update((x) => ((x.mode = "deleteFillet"), x.faces.push(r)));
  });
  const v2 = await waitVolume(box);
  await page.keyboard.press("Enter");
  await settle();
  check("delete fillet on the imported body", Math.abs(v2 - box) < 0.05, `volume=${v2.toFixed(2)}`);

  // ---- draft analysis (plain box: sides need draft) ----
  await page.evaluate(() => window.cad.commands.run("draftcheck"));
  await page.waitForSelector('[data-k="dc-result"]');
  const counts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-k="dc-result"] tr')].map((tr) => [tr.dataset.cls, Number(tr.dataset.count)])));
  check("draft analysis: 4 side faces lack draft, top / bottom drafted", counts.insufficient === 4 && counts.positive === 1 && counts.negative === 1, JSON.stringify(counts));
  await page.evaluate(() => window.cad.finishCommand(window.cad.command, true));
  await settle();

  // ---- weldment frame: 400 × 300 rectangle of □50 tube, cut list ----
  await page.evaluate(async () => {
    window.cad.store.dirty = false;
    window.cad.asm.store.dirty = false;
    await window.cad.newDocument();
  });
  await settle();
  await page.evaluate(() => window.cad.createSketch({ origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, "XY 平面"));
  await page.waitForFunction(() => window.cad.mode === "sketch");
  await page.keyboard.press("r");
  const p0 = await S(0, 0);
  await page.mouse.click(p0.x, p0.y);
  const p1 = await S(20, 10);
  await page.mouse.move(p1.x, p1.y);
  await page.keyboard.type("400");
  await page.keyboard.press("Tab");
  await page.keyboard.type("300");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Enter");
  await settle();
  await page.evaluate(() => window.cad.commands.run("frame"));
  await page.waitForSelector('[data-k="cutlist-total"]');
  await page.evaluate(() => {
    window.cad.command.update((x) => ((x.section = "sqtube"), (x.size = "□50×50×2.3"), (x.miter = true)));
  });
  await page.waitForFunction(() => window.cad.bodies.length === 4, null, { timeout: 180000 });
  await settle();
  const total = await page.locator('[data-k="cutlist-total"]').textContent();
  const rows = await page.locator(".cutlist-table tr").count();
  check("cut list shows 4 members and 1400 mm total", /4 本/.test(total) && /1,?400/.test(total), total);
  check("cut list rows (2 lengths, mitered)", rows === 3 && (await page.locator(".cutlist-table").textContent()).includes("45°"), `${rows - 1} rows`);
  await page.keyboard.press("Enter");
  await settle();
  check("frame built: 4 member bodies", (await page.evaluate(() => window.cad.bodies.length)) === 4);
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  server.httpServer.close();
}
if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("e2e-direct-special: all checks passed");
