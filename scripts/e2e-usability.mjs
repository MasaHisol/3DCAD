// End-to-end: stage 8 操作性.
//  1. コマンド提案: a planar face selected → 「2D スケッチ」 offered first; Tab / Esc on the bar;
//     after repeating A→B (全体表示 → ホーム ビュー) B ranks first after A, also in the command search;
//  2. カスタマイズ: rebind a shortcut and use it; hide a ribbon button and add a マイタブ; switch the
//     mouse preset and check middle-drag orbit vs pan; export / import round trip; settings survive a reload.
//   npm run build && node scripts/e2e-usability.mjs
// CHROMIUM_PATH: Chromium binary, E2E_PORT: preview port (default 4970).
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4970);
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const T = { timeout: 120000 };
const firstSuggestion = () => page.evaluate(() => document.querySelector(".sg-bar.show .sg-btn")?.dataset.cmd ?? null);
const waitFirst = (id) => page.waitForFunction((id) => document.querySelector(".sg-bar.show .sg-btn")?.dataset.cmd === id, id, { timeout: 15000 }).then(() => true, () => false);
const openSettings = async (tab) => {
  await page.evaluate(() => window.cad.openSettings());
  await page.click(`.us-settings [role=tab][data-tab="${tab}"]`);
};
const closeSettings = async () => {
  await page.click(".modal-foot .btn.primary");
  await page.waitForFunction(() => !document.querySelector(".modal-back"));
};
const ribbonTab = (label) => page.locator(".rb-tab", { hasText: label }).first().click();
const usage = () => page.evaluate(() => JSON.parse(JSON.stringify(window.cadUsability.state.stats)));

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, T);
  await page.mouse.click(5, 5);
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, T);
  await page.waitForTimeout(300);

  // ------------------------------------------------------------ 1. suggestions ---
  check("bar offers a first command with nothing selected", (await waitFirst("sketch")) || !!(await firstSuggestion()), String(await firstSuggestion()));
  // click a planar face on screen
  const pt = await page.evaluate(() => {
    const cad = window.cad;
    cad.vp.fitAll(false);
    for (let bi = 0; bi < cad.pickBodies.length; bi++) {
      const b = cad.pickBodies[bi];
      for (let i = 0; i < b.faces.length; i++) {
        if (b.faces[i].type !== "PLANE") continue;
        const p = cad.vp.worldToScreen(b.faces[i].center);
        const hit = cad.vp.pick({ clientX: p.x, clientY: p.y }, new Set(["face"]));
        if (hit && hit.kind === "face" && cad.pickBodies[hit.body].faces[hit.index].type === "PLANE") return p;
      }
    }
    return null;
  });
  if (pt) await page.mouse.click(pt.x, pt.y);
  check("a planar face is selected by clicking", await page.evaluate(() => window.cad.vp.selection.length === 1 && window.cad.pickBodies[window.cad.vp.selection[0].body].faces[window.cad.vp.selection[0].index].type === "PLANE"), JSON.stringify(pt));
  check("planar face → 「スケッチ」 suggested first", await waitFirst("sketch"), String(await firstSuggestion()));
  const bar = await page.evaluate(() => ({ n: document.querySelectorAll(".sg-bar.show .sg-btn").length, label: document.querySelector(".sg-bar .sg-btn .sg-label")?.textContent, kbd: document.querySelector(".sg-bar .sg-btn kbd")?.textContent }));
  check("bar shows 3-5 buttons with label and shortcut", bar.n >= 3 && bar.n <= 5 && bar.label.includes("スケッチ") && bar.kbd === "S", JSON.stringify(bar));
  // keyboard: Tab focuses the bar, arrow cycles, Esc dismisses
  await page.mouse.move(700, 840);
  await page.keyboard.press("Tab");
  const foc = await page.evaluate(() => document.activeElement?.closest?.(".sg-bar") ? document.activeElement.dataset.cmd : null);
  await page.keyboard.press("ArrowRight");
  const foc2 = await page.evaluate(() => document.activeElement?.dataset?.cmd ?? null);
  check("Tab focuses the suggestions, → cycles", foc === "sketch" && foc2 && foc2 !== "sketch", `${foc} ${foc2}`);
  await page.keyboard.press("Escape");
  check("Esc dismisses the bar", await page.evaluate(() => !document.querySelector(".sg-bar.show")));
  await page.evaluate(() => window.cad.vp.setSelection([]));

  // learned transitions: 全体表示 → ホーム ビュー, four times, then 全体表示
  await ribbonTab("表示");
  for (let i = 0; i < 4; i++) {
    await page.click('.rb-btn[data-cmd="fit"]');
    await page.click('.rb-btn[data-cmd="home"]');
  }
  await page.click('.rb-btn[data-cmd="fit"]');
  const st = await usage();
  check("command runs are recorded locally", st.trans.fit?.home === 4 && st.last === "fit", JSON.stringify(st.trans.fit));
  check("after repeating A→B, B (ホーム ビュー) ranks first after A", await waitFirst("home"), String(await firstSuggestion()));
  check("usage stored in localStorage", await page.waitForFunction(() => JSON.parse(localStorage.getItem("3dcad.usage") ?? "{}").trans?.fit?.home === 4, null, { timeout: 5000 }).then(() => true, () => false));
  await page.mouse.move(700, 840);
  await page.keyboard.press("Control+k");
  await page.waitForSelector(".cmd-search .cmd-item");
  const top = await page.evaluate(() => document.querySelector(".cmd-search .cmd-item .cmd-label")?.textContent);
  check("command search ranks the suggestion first (empty query)", top === "ホーム ビュー", top);
  await page.keyboard.type("ほーむ");
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelector(".cmd-search-back")?.remove());

  // ------------------------------------------------------------- 2. customise ---
  // rebind 測定 (M) to U
  await openSettings("keys");
  await page.fill('.us-settings input[placeholder="コマンド名・キー"]', "測定");
  await page.click('.key-cap[data-cmd="measure"]');
  await page.keyboard.press("u");
  await page.waitForFunction(() => document.querySelector('.key-cap[data-cmd="measure"]')?.textContent === "U");
  // conflict: try E (押し出し) on 測定, then cancel the replace dialog
  await page.click('.key-cap[data-cmd="measure"]');
  await page.keyboard.press("e");
  const conflict = await page.waitForSelector(".modal-back:last-of-type .confirm-msg", { timeout: 5000 }).then((e) => e.textContent(), () => "");
  check("binding a used key asks about the conflict", conflict.includes("押し出し"), conflict);
  await page.locator(".modal-back:last-of-type .modal-foot .btn", { hasText: "キャンセル" }).click();
  await page.waitForFunction(() => document.querySelector('.key-cap[data-cmd="measure"]')?.textContent === "U");
  await closeSettings();
  await ribbonTab("3D モデル");
  const before = (await usage()).counts.measure ?? 0;
  await page.mouse.move(700, 600);
  await page.keyboard.press("u");
  await page.waitForFunction((n) => (window.cadUsability.state.stats.counts.measure ?? 0) > n, before, { timeout: 5000 }).catch(() => {});
  const after = await usage();
  check("rebound shortcut U runs 測定", (after.counts.measure ?? 0) === before + 1 && after.last === "measure", JSON.stringify({ before, after: after.counts.measure }));
  await ribbonTab("検査");
  check("ribbon button label shows the new key", await page.evaluate(() => document.querySelector('.rb-btn[data-cmd="measure"]')?.getAttribute("aria-label")?.includes("(U)")));
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.mouse.move(700, 600);
  await page.keyboard.press("m");
  await page.waitForTimeout(200);
  check("old key M no longer runs 測定", ((await usage()).counts.measure ?? 0) === before + 1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // hide フィレット in the 3D モデル tab, add 押し出し to マイタブ
  await ribbonTab("3D モデル");
  check("フィレット is in the ribbon", (await page.locator('.rb-btn[data-cmd="fillet"]').count()) === 1);
  await openSettings("ribbon");
  await page.selectOption('select[data-us="ribbon-tab"]', "model");
  await page.uncheck('.us-rb-list input[data-hide="fillet"]');
  await page.click('.us-rb-list button[data-my="extrude"]');
  await closeSettings();
  await ribbonTab("3D モデル");
  check("hidden ribbon button is gone", (await page.locator('.rb-btn[data-cmd="fillet"]').count()) === 0);
  await ribbonTab("マイタブ");
  check("マイタブ holds 押し出し", await page.evaluate(() => [...document.querySelectorAll(".rb-btn")].map((b) => b.dataset.cmd).join(",") === "extrude"));

  // mouse presets: middle drag = pan (Inventor) / orbit (SOLIDWORKS)
  const mid = async () => {
    const box = await page.locator(".viewport canvas, canvas").first().boundingBox();
    const x = box.x + box.width * 0.3, y = box.y + box.height * 0.5;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: "middle" });
    const m = await page.evaluate(() => window.cad.vp.drag?.mode ?? null);
    await page.mouse.move(x + 20, y + 10);
    await page.mouse.up({ button: "middle" });
    return m;
  };
  const m0 = await mid();
  await openSettings("mouse");
  await page.selectOption('select[data-us="nav"]', "solidworks");
  const wheel = await page.evaluate(() => window.cad.vp.invertWheel);
  await closeSettings();
  const m1 = await mid();
  check("mouse preset: Inventor middle = pan, SOLIDWORKS middle = orbit", m0 === "pan" && m1 === "orbit", `${m0} ${m1}`);
  check("preset sets its wheel direction", wheel === true);
  await openSettings("mouse");
  await page.selectOption('select[data-us="nav"]', "catia");
  await closeSettings();
  check("CATIA: middle = pan", (await mid()) === "pan");

  // export / import round trip
  await openSettings("presets");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click('button[data-us="export"]')]);
  const path = await dl.path();
  const json = JSON.parse(readFileSync(path, "utf8"));
  check("export holds every setting", json.format === "3dcad-settings" && json.settings.keys.measure === "U" && json.settings.ribbon.hidden.includes("model:fillet") && json.settings.nav === "catia", JSON.stringify(json.settings).slice(0, 200));
  await page.fill('input[data-us="preset-name"]', "e2e");
  await page.click('button[data-us="preset-save"]');
  await closeSettings();
  // back to defaults
  await page.evaluate(() => window.cadUsability.importSettings(JSON.stringify({ format: "3dcad-settings", version: 1, settings: {} })));
  await ribbonTab("3D モデル");
  const reset = await page.evaluate(() => ({ fillet: !!document.querySelector('.rb-btn[data-cmd="fillet"]'), nav: window.cad.vp.navPreset, my: [...document.querySelectorAll(".rb-tab")].some((t) => t.textContent === "マイタブ") }));
  check("defaults restored", reset.fillet && reset.nav === "inventor" && !reset.my, JSON.stringify(reset));
  await openSettings("presets");
  const [fc] = await Promise.all([page.waitForEvent("filechooser"), page.click('button[data-us="import"]')]);
  await fc.setFiles(path);
  await page.waitForFunction(() => window.cad.vp.navPreset === "catia", null, { timeout: 5000 }).catch(() => {});
  await closeSettings();
  await ribbonTab("3D モデル");
  const back = await page.evaluate(() => ({ fillet: !!document.querySelector('.rb-btn[data-cmd="fillet"]'), nav: window.cad.vp.navPreset, key: window.cadUsability.state.prefs.keys.measure }));
  check("import restores the exported settings", !back.fillet && back.nav === "catia" && back.key === "U", JSON.stringify(back));
  check("named preset stored", await page.evaluate(() => !!JSON.parse(localStorage.getItem("3dcad.presets") ?? "{}").e2e));

  // turn suggestions off, reload: everything persists
  await openSettings("suggest");
  await page.uncheck('input[data-us="suggest"]');
  await closeSettings();
  check("suggestions can be switched off", await page.evaluate(() => !document.querySelector(".sg-bar.show")));
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady, null, T);
  const persisted = await page.evaluate(() => ({ nav: window.cad.vp.navPreset, key: window.cadUsability.state.prefs.keys.measure, fillet: !!document.querySelector('.rb-btn[data-cmd="fillet"]'), suggest: window.cadUsability.state.prefs.suggest, uses: window.cadUsability.state.stats.trans.fit?.home }));
  check("settings and usage survive a reload", persisted.nav === "catia" && persisted.key === "U" && !persisted.fillet && persisted.suggest === false && persisted.uses === 4, JSON.stringify(persisted));
  check("no page errors", errors.length === 0, errors.join(" | "));
} catch (e) {
  console.error(e);
  failed++;
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall usability checks passed");
process.exit(failed ? 1 : 0);
