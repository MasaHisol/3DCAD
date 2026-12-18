// Visual regression of the UI-kit panels (R6), light + dark theme.
// Screenshots of each migrated panel / dialog are compared with the baselines in
// tests/visual/*.png (per-pixel diff in the browser, small tolerance).
//   npm run build && node scripts/e2e-visual.mjs
//   UPDATE_VISUAL=1 node scripts/e2e-visual.mjs   ← rewrite the baselines (review the PNGs before committing)
// A missing baseline is written and reported as "new" (not a failure).
// Baselines depend on the fonts / renderer of the machine; when CI renders
// differently, regenerate them there with UPDATE_VISUAL=1.
// CHROMIUM_PATH: Chromium binary, E2E_PORT: preview port (default 4992),
// VISUAL_TOLERANCE: max share of differing pixels (default 0.005 = 0.5 %).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

const port = +(process.env.E2E_PORT || 4992);
const update = !!process.env.UPDATE_VISUAL;
const tolerance = +(process.env.VISUAL_TOLERANCE || 0.005);
const dir = new URL("../tests/visual/", import.meta.url);
mkdirSync(dir, { recursive: true });
const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
const url = `http://localhost:${port}/`;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--font-render-hinting=none", "--disable-lcd-text"],
});
const context = await browser.newContext({ viewport: { width: 1400, height: 860 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
// Pin every UI font to the bundled IPA P Gothic so text metrics do not depend on
// the fonts installed on the machine (local vs CI runners rendered panels 1–26 px apart).
const pinned = readdirSync(new URL("../dist/assets/", import.meta.url)).find((n) => /^ipagp-.*\.ttf$/.test(n));
if (pinned)
  await context.addInitScript((href) => {
    const add = () => {
      const st = document.createElement("style");
      st.textContent = `@font-face{font-family:"VisualPin";src:url("${href}")}*,*::before,*::after{font-family:"VisualPin",sans-serif!important}`;
      document.head.appendChild(st);
    };
    if (document.head) add();
    else document.addEventListener("DOMContentLoaded", add, { once: true });
  }, `/assets/${pinned}`);
let page = await context.newPage();
const errors = [];
const watch = (p) => p.on("pageerror", (e) => errors.push(e.message));
watch(page);
let failed = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  if (!ok) failed++;
};
const settle = async () => {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 120000 });
  await page.waitForTimeout(300);
};

/** Fraction of pixels differing by more than `thr` (0..255 per channel), computed in the page. */
const diff = (a, b) =>
  page.evaluate(
    async ([a, b]) => {
      const load = (b64) =>
        new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = `data:image/png;base64,${b64}`;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      if (ia.width !== ib.width || ia.height !== ib.height) return { ratio: 1, size: `${ia.width}x${ia.height} vs ${ib.width}x${ib.height}` };
      const px = (img) => {
        const c = document.createElement("canvas");
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0);
        return g.getImageData(0, 0, img.width, img.height).data;
      };
      const da = px(ia), db = px(ib);
      let n = 0;
      for (let i = 0; i < da.length; i += 4) if (Math.max(Math.abs(da[i] - db[i]), Math.abs(da[i + 1] - db[i + 1]), Math.abs(da[i + 2] - db[i + 2])) > 32) n++;
      return { ratio: n / (da.length / 4) };
    },
    [a, b],
  );

/** Runs a registry command through its ribbon button (opens the "表示" tab first). */
const cmd = async (id) => {
  await page.locator(".rb-tab", { hasText: "表示" }).first().click();
  await page.click(`[data-cmd="${id}"]`);
};
const theme = (t) => page.evaluate((t) => (document.documentElement.dataset.theme = t), t);
/** Screenshot `sel` in both themes and compare with tests/visual/<name>-<theme>.png. */
async function shoot(name, sel, mask = []) {
  for (const t of ["light", "dark"]) {
    await theme(t);
    await page.waitForTimeout(150);
    const loc = page.locator(sel).first();
    const png = await loc.screenshot({ animations: "disabled", caret: "hide", mask: mask.map((m) => page.locator(m)), maskColor: "#888888" });
    const file = new URL(`${name}-${t}.png`, dir);
    if (update || !existsSync(file)) {
      writeFileSync(file, png);
      console.log(`• ${name}-${t}: baseline ${update ? "updated" : "new"}`);
      continue;
    }
    const r = await diff(png.toString("base64"), readFileSync(file).toString("base64"));
    if (r.ratio > tolerance) writeFileSync(new URL(`${name}-${t}.actual.png`, dir), png);
    check(`${name} (${t})`, r.ratio <= tolerance, r.size ?? `${(r.ratio * 100).toFixed(3)} % differ`);
  }
  await theme("light");
}
const clean = async () => {
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("3dcad");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
};

try {
  await page.goto(url);
  await clean();
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady);
  await page.mouse.click(5, 5);

  // ------------------------------------------------ assembly: BOM, hidden, views
  await page.evaluate(() => window.cad.loadSampleAssembly());
  await page.waitForFunction(() => window.cad.asm.bodyMap.length >= 3 && !window.cad.asm.loading, null, { timeout: 120000 });
  await settle();
  await page.evaluate(() => window.cad.asm.openBom());
  await page.waitForSelector("#bom-panel tr.bom-row");
  await page.waitForFunction(() => [...document.querySelectorAll("#bom-panel tr.bom-row")].every((r) => /\d/.test(r.children[5]?.textContent ?? "")), null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(300);
  await shoot("bom-panel", "#bom-panel");
  await page.click("#bom-panel .fp-close");

  await page.evaluate(() => window.cad.viewCtx.hide([window.cad.viewCtx.items()[0].id]));
  await cmd("view-hidden");
  await page.waitForSelector("#hidden-panel .hidden-row");
  await shoot("hidden-panel", "#hidden-panel");
  await page.click("#hidden-panel .fp-close");
  await page.evaluate(() => window.cad.viewCtx.showAll());

  await cmd("view-states");
  await page.waitForSelector("#views-panel");
  await shoot("views-panel", "#views-panel");
  await page.click("#views-panel .fp-close");

  // ------------------------------------------------ part: section, measure, settings
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.env === "part" && window.cad.bodies.length > 0, null, { timeout: 120000 });
  await settle();
  await page.evaluate(() => window.cad.toggleSectionView());
  await page.waitForSelector("[data-testid=section-panel]");
  await shoot("section-panel", "[data-testid=section-panel]");
  await page.evaluate(() => window.cad.toggleSectionView());

  await page.evaluate(() => window.cad.commands.run("measure"));
  await page.waitForSelector("[data-measure-panel]");
  await shoot("measure-panel", "[data-measure-panel]");
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.cad.command && window.cad.finishCommand(window.cad.command, false));

  await page.evaluate(() => window.cad.openSettings());
  await page.waitForSelector(".modal");
  await page.waitForTimeout(300);
  await shoot("settings-dialog", ".modal");
  const a11y = await page.evaluate(() => {
    const m = document.querySelector(".modal");
    const lab = document.getElementById(m.getAttribute("aria-labelledby") ?? "");
    return { modal: m.getAttribute("aria-modal"), label: lab?.textContent, focusInside: m.contains(document.activeElement) };
  });
  check("dialog is labelled and holds focus", a11y.modal === "true" && a11y.label === "オプション" && a11y.focusInside, JSON.stringify(a11y));
  for (let i = 0; i < 8; i++) await page.keyboard.press("Tab");
  check("Tab stays inside the dialog (focus trap)", await page.evaluate(() => document.querySelector(".modal").contains(document.activeElement)));
  await page.keyboard.press("Escape");
  check("Esc closes the dialog", (await page.locator(".modal").count()) === 0);

  // ------------------------------------------------ recovery dialog (after a crash)
  await page.evaluate(() => window.cad.store.mutate("rename", (d) => (d.name = "視覚テスト")));
  await page.waitForTimeout(1800);
  const cdp = await context.newCDPSession(page);
  cdp.send("Page.crash").catch(() => {});
  await page.waitForEvent("crash", { timeout: 10000 }).catch(() => {});
  await page.close().catch(() => {});
  page = await context.newPage();
  watch(page);
  await page.goto(url);
  await page.locator(".modal-back", { hasText: "作業内容の復元" }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(300);
  await shoot("recovery-dialog", ".modal", [".recovery-item span"]);
  await page.keyboard.press("Escape");
} catch (e) {
  console.error(e);
  failed++;
}
check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
await browser.close();
server.httpServer.close();
console.log(failed ? `\n${failed} visual check(s) failed (see tests/visual/*.actual.png)` : "\nvisual checks passed");
process.exit(failed ? 1 : 0);
