// End-to-end: stage 6 parametric modelling.
//  1. equations: if()/comparisons drive the model, a cycle is reported;
//  2. configurations: switching the active configuration in the 構成 dialog changes
//     the geometry (parameters + suppressed feature) and the BOM part number;
//     export per configuration gives one STEP per part number;
//  3. dimension optimisation (job, cancellable): minimise the mass of a plate
//     subject to W*T^3 >= 64000 -> analytic optimum W = 20 (bound), T = 3200^(1/3);
//  4. U2 design library: register a mechanism block, place it twice with different
//     parameters (two sub-assemblies with different geometry), pack round trip.
//   npm run build && node scripts/e2e-parametric.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4181);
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
const T = { timeout: 120000 };
/** Waits for the part regeneration to finish with `n` bodies and returns the volume. */
const volume = () =>
  page.evaluate(async () => {
    const c = window.cad;
    await new Promise((r) => setTimeout(r, 0));
    return (await c.kernel.massProps()).volume;
  });
const waitVolume = (v, tol = 1) => page.waitForFunction(async ([v, tol]) => Math.abs((await window.cad.kernel.massProps()).volume - v) < tol, [v, tol], { ...T, polling: 200 });

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("3dcad");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, T);
  await page.mouse.click(5, 5);

  // --------------------------------------------------------- equations ---
  await page.evaluate(() => {
    const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
    const P = (name, expr) => ({ name, expr, unit: "mm", kind: "user" });
    window.cad.openPartDocument({
      format: "3dcad-part", version: 1, name: "ブラケット", units: "mm",
      params: [P("W", "100"), P("D", "50"), P("T", "if(W > 80, 10, 5)"), P("BossH", "20")],
      features: [
        { id: "base", type: "box", name: "ベース", plane: XY, center: [0, 0], a: "W", b: "D", c: "T", op: "new" },
        { id: "boss", type: "box", name: "ボス", plane: { ...XY, origin: [0, 0, 0] }, center: [0, 0], a: "10", b: "10", c: "BossH", op: "join" },
      ],
      endOfPart: 2, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: { パーツ番号: "BR-100" },
      family: { columns: ["W"], active: 0, rows: [{ name: "標準", values: ["100"], suppress: [], iprops: { パーツ番号: "BR-100" } }, { name: "小型", values: ["60"], suppress: ["boss"], iprops: { パーツ番号: "BR-060" } }] },
    });
  });
  // base 100x50x10 + boss 10x10x(20-10) above the base
  await waitVolume(100 * 50 * 10 + 10 * 10 * 10);
  check("equation with if() drives the model", true);

  await page.locator(".rb-tab", { hasText: "管理" }).click();
  await page.locator('[data-cmd="equations"]').click();
  await page.locator(".eq-text").fill("W = 100\nD = 50\nT = if(W > 80, 10, 5)\nBossH = T + 5 + Loop\nLoop = BossH / 2");
  await page.waitForFunction(() => document.querySelector(".eq-status")?.textContent.includes("循環参照"));
  check("cycle reported in the equations dialog", (await page.locator(".eq-status").innerText()).includes("BossH"));
  await page.locator(".eq-text").fill("W = 100\nD = 50\nT = if(W > 80, 10, 5)\nBossH = max(T * 2, 15) + 5  # ボス高さ");
  await page.locator(".modal-foot .btn", { hasText: "適用" }).click();
  await waitVolume(100 * 50 * 10 + 10 * 10 * 15);
  check("equations applied", await page.evaluate(() => window.cad.store.doc.params.find((p) => p.name === "BossH").comment === "ボス高さ"));

  // ---------------------------------------------------- configurations ---
  await page.locator('[data-cmd="configs"]').click();
  await page.locator('input[data-cfg="1"]').check();
  await page.locator(".modal-foot .btn", { hasText: "適用" }).click();
  // 小型: W = 60 -> T = 5, boss suppressed
  await waitVolume(60 * 50 * 5);
  const pn = await page.evaluate(() => [window.cad.store.doc.iprops["パーツ番号"], window.cad.store.doc.features.find((f) => f.id === "boss").suppressed]);
  check("switching the configuration changes geometry and part number", pn[0] === "BR-060" && pn[1] === true, JSON.stringify(pn));
  await page.evaluate(() => window.parametric().then((m) => m.switchConfig(window.cad, 0)));
  await waitVolume(100 * 50 * 10 + 10 * 10 * 15);
  check("switching back restores the standard configuration", (await page.evaluate(() => window.cad.store.doc.iprops["パーツ番号"])) === "BR-100");
  const exp = await page.evaluate(async () => {
    const z = await (await window.parametric()).exportConfigs(window.cad, "step");
    return { files: z.files, size: z.bytes.length };
  });
  check("export per configuration", exp.files.join() === "BR-100.step,BR-060.step" && exp.size > 1000, JSON.stringify(exp));
  // BOM: both configurations placed in an assembly list their own part numbers
  const cfgDocs = await page.evaluate(async () => {
    const m = await window.parametric();
    return [m.configVariant(window.cad.store.doc, 0), m.configVariant(window.cad.store.doc, 1)];
  });
  await page.evaluate((docs) => {
    const I = (x) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
    window.cad.loadAssembly({ format: "3dcad-assembly", version: 1, name: "BOM確認", parts: docs.map((d, i) => ({ id: `p${i}`, name: d.name, kind: "part", doc: d })), components: docs.map((d, i) => ({ id: `c${i}`, name: `${d.name}:1`, partId: `p${i}`, matrix: I(i * 150), grounded: true })), constraints: [], params: [], iprops: {} }, "BOM確認.3dca");
  }, cfgDocs);
  await page.waitForFunction(() => window.cad.asm.parts.size >= 2 && !window.cad.asm.loading, null, T);
  await page.evaluate(() => window.cad.asm.openBom());
  await page.waitForFunction(() => [...document.querySelectorAll(".bom-table")].some((m) => m.textContent.includes("BR-060") && m.textContent.includes("BR-100")), null, T);
  check("BOM lists the part number of each configuration", true);
  await page.evaluate(() => window.cad.asm.bom.close?.());

  // ------------------------------------------------------ optimisation ---
  await page.evaluate(() => {
    const XY = { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] };
    const P = (name, expr) => ({ name, expr, unit: "mm", kind: "user" });
    window.cad.openPartDocument({
      format: "3dcad-part", version: 1, name: "板", units: "mm",
      params: [P("W", "100"), P("T", "10")],
      features: [{ id: "plate", type: "box", name: "板", plane: XY, center: [0, 0], a: "W", b: "50", c: "T", op: "new" }],
      endOfPart: 1, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: { パーツ番号: "PL-1" },
    });
  });
  // the modified bracket asks before it is discarded
  await page.waitForFunction(() => (window.cad.env === "part" && window.cad.store.doc.name === "板") || [...document.querySelectorAll(".modal-foot .btn")].some((b) => b.textContent.includes("破棄して続行")), null, T);
  if (await page.locator(".modal-foot .btn", { hasText: "破棄して続行" }).count()) await page.locator(".modal-foot .btn", { hasText: "破棄して続行" }).click();
  await page.waitForFunction(() => window.cad.env === "part" && window.cad.store.doc.name === "板", null, T);
  await waitVolume(100 * 50 * 10);
  // cancel works (job manager)
  const cancelled = await page.evaluate(async () => {
    const m = await window.parametric();
    const ac = new AbortController();
    const p = m.runOptimization(window.cad, { vars: [{ name: "W", lo: 20, hi: 200 }], objective: "mass", constraints: [] }, (n) => n >= 3 && ac.abort(), ac.signal);
    try {
      await p;
      return false;
    } catch (e) {
      return e.name === "AbortError" || !!e.cancelled;
    }
  });
  check("optimisation is cancellable", cancelled);
  // through the dialog
  await page.locator(".rb-tab", { hasText: "管理" }).click();
  await page.locator('[data-cmd="optimize"]').click();
  await page.locator('input[data-var="W"]').check();
  await page.locator('input[data-lo="W"]').fill("20");
  await page.locator('input[data-hi="W"]').fill("200");
  await page.locator('input[data-var="T"]').check();
  await page.locator('input[data-lo="T"]').fill("2");
  await page.locator('input[data-hi="T"]').fill("20");
  await page.locator(".opt-cons").fill("W * T^3 >= 64000");
  await page.locator(".opt-max").fill("300");
  const t0 = Date.now();
  await page.locator(".opt-run").click();
  await page.waitForFunction(() => document.querySelector(".opt-out")?.dataset.done === "1" || /できませんでした/.test(document.querySelector(".opt-out")?.textContent ?? ""), null, { timeout: 600000 });
  console.log("  ", await page.locator(".opt-out").innerText(), `(${Date.now() - t0} ms)`);
  await page.locator(".opt-apply").click();
  await page.locator(".modal-foot .btn", { hasText: "閉じる" }).click();
  const opt = await page.evaluate(() => Object.fromEntries(window.cad.store.doc.params.map((p) => [p.name, Number(p.expr)])));
  const Tstar = Math.cbrt(3200);
  check("optimum W at its lower bound", Math.abs(opt.W - 20) < 0.2, JSON.stringify(opt));
  check("optimum T matches 3200^(1/3)", Math.abs(opt.T - Tstar) / Tstar < 0.005, `${opt.T} vs ${Tstar.toFixed(4)}`);
  await waitVolume(opt.W * 50 * opt.T, 5);
  const mass = ((await volume()) / 1000) * 7.85;
  const massStar = (20 * 50 * Tstar * 7.85) / 1000;
  check("optimised mass within 1 % of the analytic optimum", Math.abs(mass - massStar) / massStar < 0.01, `${mass.toFixed(2)} g vs ${massStar.toFixed(2)} g`);

  // ------------------------------------------------------- U2 library ---
  await page.evaluate(() => {
    const box = (name, w, d, h) => ({
      format: "3dcad-part", version: 1, name, units: "mm",
      params: [{ name: "L", expr: String(w), unit: "mm", kind: "user" }, { name: "d", expr: String(d), unit: "mm", kind: "user" }, { name: "h", expr: String(h), unit: "mm", kind: "user" }],
      features: [{ id: "b", type: "box", name: "直方体1", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] }, center: [0, 0], a: "L", b: "d", c: "h", op: "new" }],
      endOfPart: 1, material: { name: "鋼", density: 7.85, color: "#b9bec5" }, iprops: { パーツ番号: name },
    });
    const I = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
    window.cad.loadAssembly({
      format: "3dcad-assembly", version: 1, name: "リニアユニット",
      parts: [{ id: "pr", name: "レール", kind: "part", doc: box("レール", 100, 20, 10) }, { id: "ps", name: "スライダ", kind: "part", doc: box("スライダ", 30, 30, 15) }],
      components: [{ id: "r1", name: "レール:1", partId: "pr", matrix: I(0, 0, 0), grounded: true }, { id: "s1", name: "スライダ:1", partId: "ps", matrix: I(0, 0, 10), grounded: false }],
      constraints: [], params: [], iprops: {},
    }, "リニアユニット.3dca");
  });
  await page.waitForFunction(() => window.cad.asm.parts.size >= 2 && !window.cad.asm.loading && [...window.cad.asm.parts.values()].every((p) => p.bodies.length), null, T);
  // register through the dialog (kind = 機構ブロック, expose L only)
  await page.evaluate(() => window.parametric().then((m) => m.openUserLibrary(window.cad)));
  await page.locator(".btn", { hasText: "現在のドキュメントを登録" }).click();
  await page.locator(".ulib-name").fill("リニアユニット");
  await page.locator('input[data-exp="d"]').uncheck();
  await page.locator('input[data-exp="h"]').uncheck();
  await page.locator(".modal-foot .btn", { hasText: "登録" }).click();
  const reg = await page.evaluate(async () => (await (await window.parametric()).listItems()).map((i) => ({ name: i.name, kind: i.kind, exposed: i.exposed.map((e) => e.name), thumb: !!i.thumbnail })));
  check("block registered with exposed parameters and thumbnail", reg.length === 1 && reg[0].kind === "block" && reg[0].exposed.join() === "L" && reg[0].thumb, JSON.stringify(reg));
  await page.locator(".modal-foot .btn", { hasText: "閉じる" }).click();

  // a new assembly: place the block twice with different L from the browse dialog
  // (the unchanged slider is shared between the two placements: 3 part definitions)
  await page.evaluate(() => window.cad.loadAssembly({ format: "3dcad-assembly", version: 1, name: "装置", parts: [], components: [], constraints: [], params: [], iprops: {} }, "装置.3dca"));
  await page.waitForFunction(() => window.cad.env === "assembly" && !window.cad.asm.loading, null, T);
  const placeWith = async (L) => {
    await page.locator('[data-cmd="asm-user-library"]').click();
    await page.locator(".ulib-search").fill("リニア");
    await page.locator('.ulib-card[data-item="リニアユニット"]').click();
    await page.locator('input[data-ov="L"]').fill(String(L));
    await page.locator(".ulib-place").click();
    await page.locator(".modal-foot .btn", { hasText: "閉じる" }).click();
  };
  await placeWith(150);
  await page.waitForFunction(() => window.cad.asm.doc.components.length >= 2, null, T);
  await placeWith(250);
  await page.waitForFunction(() => window.cad.asm.doc.components.length >= 4 && window.cad.asm.parts.size >= 3 && !window.cad.asm.loading && [...window.cad.asm.parts.values()].every((p) => p.bodies.length), null, T);
  const placed = await page.evaluate(async () => {
    const a = window.cad.asm;
    const subs = [...new Set(a.doc.components.map((c) => c.path?.[0]).filter(Boolean))];
    const rails = a.doc.parts.filter((p) => p.name === "レール").map((p) => p.doc.params.find((x) => x.name === "L").expr).sort();
    const vols = [];
    const m = await window.parametric();
    for (const p of a.doc.parts.filter((p) => p.name === "レール")) {
      const pos = a.parts.get(p.id).bodies[0].positions;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < pos.length; i += 3) (lo = Math.min(lo, pos[i])), (hi = Math.max(hi, pos[i]));
      vols.push(Math.round((await m.variantMass(window.cad, p.doc, "e2e-chk")).volume) + ":" + Math.round(hi - lo));
    }
    return { subs, rails, vols: vols.sort((x, y) => x - y) };
  });
  check("block placed twice as two sub-assemblies", placed.subs.length === 2, JSON.stringify(placed.subs));
  check("each placement has its own parameter value", placed.rails.join() === "150,250", JSON.stringify(placed.rails));
  check("and its own geometry", placed.vols.join() === `${150 * 20 * 10}:150,${250 * 20 * 10}:250`, JSON.stringify(placed.vols));

  // pack export / import round trip
  const pack = await page.evaluate(async () => {
    const m = await window.parametric();
    const text = m.packLibrary(await m.listItems());
    const items = m.readPack(text);
    return { n: items.length, name: items[0]?.name, size: text.length };
  });
  check("library pack round trip", pack.n === 1 && pack.name === "リニアユニット", JSON.stringify(pack));

  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  console.error(await page.evaluate(() => JSON.stringify({ env: window.cad.env, comps: window.cad.asm.doc.components.map((c) => [c.name, c.path]), parts: [...window.cad.asm.parts.entries()].map(([k, p]) => [k, p.bodies.length, p.error]), loading: window.cad.asm.loading, toasts: [...document.querySelectorAll(".toast")].map((t) => t.textContent) })).catch(() => ""));
  failed++;
} finally {
  await browser.close();
  server.httpServer.close();
}
if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("e2e-parametric: all checks passed");
process.exit(0);
