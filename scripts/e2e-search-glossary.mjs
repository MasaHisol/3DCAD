// End-to-end: stage 8 「全文検索・用語集・公式集」.
// Textbook: search a term → the right chapter opens scrolled to the marked hit; a glossary term in
// the article shows its tooltip and links to the glossary; a formula calculator computes with units.
// CAD window: the learning center's 全文検索 tab and the help search list textbook hits.
//   npm run build && node scripts/e2e-search-glossary.mjs
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 5031);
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
const base = `http://localhost:${port}`;

try {
  // ---- textbook: full-text search
  await page.goto(`${base}/textbook.html`);
  await page.waitForSelector(".tb-search");
  await page.keyboard.press("Control+k");
  check("Ctrl+K focuses the search box", await page.evaluate(() => document.activeElement?.classList.contains("tb-search")));
  await page.keyboard.type("座屈");
  await page.waitForSelector(".tb-hits li", { timeout: 60000 });
  const stat = await page.textContent(".tb-search-stat");
  const first = await page.evaluate(() => [...document.querySelectorAll(".tb-hits li[data-type=textbook]")].map((li) => li.dataset.id).slice(0, 3));
  check("search lists the buckling chapter first among chapters", first[0] === "buckling", JSON.stringify({ first, stat }));
  const ms = Number(/([\d.]+) ms/.exec(stat)?.[1] ?? 999);
  check("query under 50 ms", ms < 50, `${ms} ms`);
  check("snippet highlights the hit", await page.evaluate(() => !!document.querySelector(".tb-hits li mark")));
  // half-width katakana query finds the same thing
  await page.goto(`${base}/textbook.html#/search/${encodeURIComponent("ﾎﾞｰﾙﾈｼﾞ")}?t=textbook`);
  await page.waitForFunction(() => document.querySelector(".tb-hits li"), null, { timeout: 30000 });
  const types = await page.evaluate(() => [...new Set([...document.querySelectorAll(".tb-hits li")].map((li) => li.dataset.type))]);
  check("type filter + kana/width normalisation", types.length === 1 && types[0] === "textbook" && (await page.evaluate(() => document.querySelector(".tb-hits li")?.dataset.id)) === "screws-power", JSON.stringify(types));

  // open the hit → chapter scrolled to the marked occurrence
  await page.goto(`${base}/textbook.html#/search/${encodeURIComponent("座屈")}`);
  await page.waitForSelector(".tb-hits li[data-id=buckling] a", { timeout: 30000 });
  await page.click(".tb-hits li[data-id=buckling] a");
  await page.waitForSelector("mark.tb-hit.current", { timeout: 10000 });
  const hit = await page.evaluate(() => {
    const m = document.querySelector("mark.tb-hit.current");
    const r = m.getBoundingClientRect();
    return { hash: location.hash, text: m.textContent, inView: r.top >= 0 && r.bottom <= innerHeight, h1: document.querySelector(".tb-article h1")?.textContent };
  });
  check("hit opens the chapter at the marked occurrence", hit.hash.startsWith("#/c/buckling") && hit.text === "座屈" && hit.inView, JSON.stringify(hit));

  // ---- glossary tooltip in the article
  const term = page.locator(".tb-body a.tb-term").first();
  await term.scrollIntoViewIfNeeded();
  const termText = await term.textContent();
  await term.hover();
  await page.waitForSelector(".tb-term-tip:not([hidden])", { timeout: 5000 });
  const tipText = await page.textContent(".tb-term-tip");
  check("glossary tooltip on hover", tipText.includes(termText) && tipText.length > termText.length + 5, JSON.stringify({ termText, tipText: tipText.slice(0, 60) }));
  await term.click();
  await page.waitForSelector(".tb-gloss-item.focus", { timeout: 5000 });
  check("term link opens its glossary entry", (await page.textContent(".tb-gloss-item.focus dt")).includes(termText));
  await page.waitForFunction(() => [...document.querySelectorAll(".tb-gloss-links a")].length > 50, null, { timeout: 30000 });
  check("glossary entries link to chapters", true);
  const nTerms = await page.evaluate(() => document.querySelectorAll(".tb-gloss-item").length);
  check("glossary has 200+ terms", nTerms >= 200, String(nTerms));

  // ---- formula calculator
  await page.goto(`${base}/textbook.html#/formulas/axial-stress`);
  await page.waitForSelector("#f-axial-stress .tb-calc-out");
  await page.fill("#f-axial-stress input[name=F]", "20000");
  await page.fill("#f-axial-stress input[name=A]", "50");
  const out = await page.textContent("#f-axial-stress .tb-calc-out");
  check("formula calculator result with units", out.trim() === "σ = 400 MPa", out);
  await page.fill("#f-natural-frequency input[name=k]", "400000");
  await page.fill("#f-natural-frequency input[name=m]", "10");
  const fn = await page.textContent("#f-natural-frequency .tb-calc-out");
  check("natural frequency calculator", fn.includes("31.83 Hz"), fn);
  check("formula is typeset", await page.evaluate(() => !!document.querySelector("#f-axial-stress .katex")));
  await page.waitForFunction(() => document.querySelector(".tb-text-formulas details"), null, { timeout: 30000 });
  check("textbook formulas collected", (await page.textContent(".tb-text-formulas h2")).match(/\d+/)?.[0] > 150);

  // ---- CAD window: learning center search and help search
  await page.goto(`${base}/`);
  await page.waitForFunction(() => window.cad, null, { timeout: 60000 });
  await page.evaluate(() => document.querySelector(".welcome")?.remove());
  await page.click(".tb-learn");
  await page.locator(".ln-tab", { hasText: "全文検索" }).click();
  await page.fill(".sr-input", "はめあい");
  await page.waitForSelector(".sr-hit", { timeout: 60000 });
  const lc = await page.evaluate(() => [...document.querySelectorAll(".sr-hit")].map((b) => `${b.dataset.type}:${b.dataset.id}`));
  check("learning center full-text search", lc.includes("textbook:tolerance") && lc.some((x) => x.startsWith("glossary:")), JSON.stringify(lc.slice(0, 6)));
  const popup = page.waitForEvent("popup");
  await page.click(".sr-hit[data-type=textbook][data-id=tolerance]");
  const tb = await popup;
  await tb.waitForSelector("mark.tb-hit.current", { timeout: 30000 });
  check("opening a textbook hit from the app jumps to it", (await tb.evaluate(() => location.hash)).startsWith("#/c/tolerance"));
  await tb.close();
  await page.keyboard.press("Escape");
  await page.evaluate(() => document.querySelectorAll(".modal-back").forEach((m) => m.remove()));
  await page.keyboard.press("F1");
  await page.waitForSelector(".help-search", { timeout: 30000 });
  await page.fill(".help-search", "座屈");
  await page.waitForSelector(".help-fulltext .sr-hit", { timeout: 30000 });
  check("help search also lists textbook hits", await page.evaluate(() => !!document.querySelector(".help-fulltext .sr-hit[data-id=buckling]")));
} catch (e) {
  console.error(e);
  failed++;
}
check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
await server.close();
if (failed) {
  console.error(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("e2e-search-glossary: all checks passed");
