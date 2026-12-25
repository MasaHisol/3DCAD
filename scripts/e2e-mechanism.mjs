// End-to-end: stage 5 mechanism features.
//  - textbook: open the mechanism simulator from a chapter link, plots react to parameters
//  - assembly steps: auto-create steps, play, export work instructions + GIF / WebM / MP4 (files checked)
//  - drive with a gear coupling: the coupled pin follows at the gear ratio; joint reactions + CSV
//   npm run build && node scripts/e2e-mechanism.mjs
import { preview } from "vite";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";

const port = Number(process.env.E2E_PORT || 4175);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const url = `http://localhost:${port}/`;
/** Click and return the downloaded file's bytes + name. */
const grab = async (click, timeout = 180000) => {
  const [dl] = await Promise.all([page.waitForEvent("download", { timeout }), click()]);
  return { name: dl.suggestedFilename(), bytes: readFileSync(await dl.path()) };
};

try {
  // ------------------------------------------------------------ textbook simulator
  await page.goto(url + "textbook.html#/c/mechanisms");
  await page.waitForSelector('a[data-sim-link="slidercrank"]');
  const links = await page.$$eval("a[data-sim-link]", (as) => as.map((a) => a.dataset.simLink));
  check("chapter links to the simulator", links.includes("fourbar") && links.includes("slidercrank") && links.includes("cam"), JSON.stringify(links));
  await page.click('a[data-sim-link="slidercrank"]');
  await page.waitForSelector('.sim[data-sim="slidercrank"] .mech-plot');
  const sim = await page.evaluate(() => ({ plots: document.querySelectorAll(".sim .mech-plot").length, sum: document.querySelector('[data-k="sim-sum"]').textContent, nan: document.querySelector(".sim-plots").innerHTML.includes("NaN") }));
  check("slider-crank simulator: plots and summary", sim.plots >= 5 && sim.sum.includes("ストローク 60.0 mm") && !sim.nan, JSON.stringify(sim));
  await page.$eval('.sim-params input[data-p="r"]', (el) => {
    el.value = "40";
    el.dispatchEvent(new Event("input"));
  });
  check("parameters update the results", (await page.textContent('[data-k="sim-sum"]')).includes("ストローク 80.0 mm"));
  const x0 = await page.$eval('[data-k="sim-view"]', (s) => s.innerHTML);
  await page.waitForFunction((x) => document.querySelector('[data-k="sim-view"]').innerHTML !== x, x0, { timeout: 10000 });
  check("model animates", true);
  await page.click('.sim-tabs a[href="#/sim/gear"]');
  await page.waitForSelector('.sim[data-sim="gear"]');
  check("gear train: reduction ratio 6", (await page.textContent('[data-k="sim-sum"]')).includes("減速比 6.000"));
  const csv = await grab(() => page.click('[data-k="sim-csv"]'));
  check("simulator CSV", csv.bytes.toString("utf8").includes("各軸の回転角_出力_deg"), csv.name);
  // a hash that is not a model (incl. an Object.prototype key or markup) falls back to the four-bar
  for (const bad of ["constructor", "%22%3E%3Cimg%20src%3Dx%3E"]) {
    await page.evaluate((h) => (location.hash = `#/sim/${h}`), bad);
    await page.waitForSelector('.sim[data-sim="fourbar"]', { timeout: 10000 }).catch(() => {});
    check(`unknown simulator model "${decodeURIComponent(bad)}" falls back safely`, (await page.locator('.sim[data-sim="fourbar"]').count()) === 1 && (await page.locator(".sim img").count()) === 0);
  }

  // ------------------------------------------------------------ assembly steps
  await page.goto(url);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("3dcad");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady);
  await page.mouse.click(5, 5);
  await page.evaluate(() => window.cad.loadSampleAssembly());
  await page.waitForFunction(() => window.cad.asm.bodyMap.length >= 3 && !window.cad.asm.loading, null, { timeout: 120000 });
  await page.click('[data-tab="assemble"]').catch(() => {});
  await page.click('[data-cmd="asm-steps"]');
  await page.waitForSelector("#steps-panel");
  await page.click('#steps-panel [data-k="steps-auto"]');
  await page.waitForFunction(() => document.querySelectorAll('#steps-panel [data-k="steps-item"]').length === 2);
  const st = await page.evaluate(() => window.cad.asm.doc.steps.map((s) => ({ comps: s.comps, d: s.dist })));
  check("steps created (one per movable component, saved in the document)", st.length === 2 && st[0].comps[0] === "c2" && st[0].d > 0, JSON.stringify(st));
  // scrub to t = 0: the pin is shown away from its place, the document matrix is unchanged
  await page.$eval('#steps-panel [data-k="steps-time"]', (el) => {
    el.value = "0";
    el.dispatchEvent(new Event("input"));
  });
  const off = await page.evaluate(() => ({ off: window.cad.asm.stepOffsets.get("c2"), y: window.cad.asm.doc.components.find((c) => c.id === "c2").matrix[13] }));
  check("step offsets displayed", Math.hypot(...off.off) > 1 && Math.abs(off.y - 35) < 1e-6, JSON.stringify(off));
  await page.click('#steps-panel [data-k="steps-play"]');
  await page.waitForFunction(() => document.querySelector('[data-k="steps-status"]').textContent.includes("手順 2/2"), null, { timeout: 30000 });
  check("play reaches the last step", true);
  const docf = await grab(() => page.click('#steps-panel [data-k="steps-doc"]'));
  const html = docf.bytes.toString("utf8");
  check("work instruction HTML with step images", html.includes("作業手順書") && (html.match(/<img src="data:image\/png/g) || []).length === 2 && html.includes("手順 2:"), `${docf.name} ${html.length} B`);
  const gif = await grab(() => page.click('#steps-panel [data-k="steps-gif"]'));
  const gifInfo = await page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/gif;base64,${b64}`)).blob();
    const bmp = await createImageBitmap(blob);
    return { w: bmp.width, h: bmp.height };
  }, gif.bytes.toString("base64"));
  check("GIF exported and decodable", gif.bytes.subarray(0, 6).toString("latin1") === "GIF89a" && gif.bytes.length > 2000 && gifInfo.w > 100, `${gif.name} ${gif.bytes.length} B ${JSON.stringify(gifInfo)}`);
  const sup = await page.evaluate(async () => ({ ve: typeof VideoEncoder !== "undefined" }));
  const webm = await grab(() => page.click('#steps-panel [data-k="steps-webm"]'));
  check("WebM exported (EBML header)", webm.bytes.subarray(0, 4).toString("hex") === "1a45dfa3" && webm.bytes.length > 1000, `${webm.name} ${webm.bytes.length} B`);
  if (sup.ve) {
    const mp4 = await grab(() => page.click('#steps-panel [data-k="steps-mp4"]'));
    check("MP4 exported (ftyp box)", mp4.bytes.subarray(4, 8).toString("latin1") === "ftyp" && mp4.bytes.length > 1000, `${mp4.name} ${mp4.bytes.length} B`);
    const vid = await page.evaluate(async (b64) => {
      const v = document.createElement("video");
      v.muted = true;
      v.src = URL.createObjectURL(await (await fetch(`data:video/webm;base64,${b64}`)).blob());
      return await new Promise((r) => {
        v.onloadedmetadata = () => r({ w: v.videoWidth, d: v.duration });
        v.onerror = () => r({ err: v.error?.code });
        setTimeout(() => r({ timeout: true }), 15000);
      });
    }, webm.bytes.toString("base64"));
    check("WebM plays back (metadata)", vid.w > 100, JSON.stringify(vid));
  } else console.log("- MP4 skipped: no WebCodecs");
  await page.click("#steps-panel .icon-btn, #steps-panel [aria-label='閉じる']").catch(() => {});
  await page.evaluate(() => window.cad.asm.stepOffsets === null || document.querySelector("#steps-panel") === null);

  // ------------------------------------------------------------ gear coupling + reactions
  await page.evaluate(async () => {
    const a = window.cad.asm;
    a.store.mutate("e2e", (d) =>
      d.constraints.push({ id: "k2", name: "挿入:2", type: "insert", a: { comp: "c1", geom: "axis", point: [-60, 10, 0], dir: [0, 1, 0], label: "ブラケット" }, b: { comp: "c3", geom: "axis", point: [0, 0, 0], dir: [0, -1, 0], label: "ピン:2" }, offset: "0" }),
    );
    await a.update();
    a.select(["k1"]);
  });
  const y30 = await page.evaluate(() => window.cad.asm.doc.components.find((c) => c.id === "c3").matrix[13]);
  await page.click('[data-cmd="asm-drive"]');
  await page.click('[data-k="motion-add-coupling"]');
  await page.waitForSelector('[data-k="motion-coupling"]');
  await page.click('.drive-btns .btn:has-text("▶▶")');
  await page.waitForFunction(() => Math.abs(window.cad.asm.doc.components.find((c) => c.id === "c2").matrix[13] - 55) < 1e-6, null, { timeout: 30000 });
  const y3 = await page.evaluate(() => window.cad.asm.doc.components.find((c) => c.id === "c3").matrix[13]);
  check("gear coupling: driven pin moves at −z1/z2 = −0.5", Math.abs(Math.abs(y3 - y30) - 10) < 1e-3, `Δ=${(y3 - y30).toFixed(4)}`);
  await page.selectOption('[data-k="motion-profile"]', "cycloid");
  await page.click('[data-k="motion-run"]');
  await page.waitForSelector('[data-k="motion-reactions"] .mech-plot', { timeout: 120000 });
  check("joint reaction graph", (await page.$$eval('[data-k="motion-reactions"] .pl-line', (l) => l.length)) >= 2);
  const mcsv = await grab(() => page.click('[data-k="motion-csv"]'));
  const head = mcsv.bytes.toString("utf8").split("\n")[0];
  check("motion CSV has drive force and joint reactions", head.includes("force_N") && head.includes("reaction_挿入:1_N") && head.includes("reaction_挿入:2_N"), head.slice(head.indexOf("force_N")));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => window.cad.asm.doc.constraints.find((c) => c.id === "k2").offset === "0", null, { timeout: 10000 });
  check("coupled constraint restored", true);

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failed ? `${failed} check(s) failed` : "all mechanism checks passed");
process.exit(failed ? 1 : 0);
