// End-to-end: 段階 2.5 R3 — one undo history for document and view steps.
// Feature edits, hide / colour (view steps), a measurement note and a parameter edit are
// undone / redone with Ctrl+Z / Ctrl+Y back and forth; every step checks the model volume,
// the body count, the visibility / colour of the bodies and the notes.
//   npm run build && node scripts/e2e-undo.mjs
// CHROMIUM_PATH: Chromium binary, E2E_PORT: preview port (default 4179).
import { preview } from "vite";
import { chromium } from "playwright";

const port = Number(process.env.E2E_PORT || 4179);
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
  await page.waitForTimeout(300);
  await page.waitForFunction(() => !document.querySelector(".busy.show"), null, { timeout: 120000 });
  await page.waitForTimeout(300);
};
const key = async (k) => {
  await page.mouse.move(700, 820);
  await page.keyboard.press(k);
  await settle();
};
const state = () =>
  page.evaluate(async () => {
    const cad = window.cad;
    const s = cad.viewCtx.state();
    return {
      v: Math.round((await cad.kernel.massProps()).volume),
      bodies: cad.bodies.length,
      hidden: [...s.hidden].sort().join(),
      colors: Object.keys(s.colors).sort().join(),
      on: cad.vp.bodies.map((_, i) => cad.vp.isBodyOn(i)).join(),
      notes: (cad.store.doc.measureNotes ?? []).length,
    };
  });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForFunction(() => window.cad && window.cad.kernelReady);
  await page.evaluate(() => window.cad.loadSample());
  await page.waitForFunction(() => window.cad.bodies.length > 0, null, { timeout: 60000 });
  await settle();
  await page.mouse.click(5, 5);

  const steps = [{ label: "start", s: await state() }];
  const record = async (label, fn, arg) => {
    await page.evaluate(fn, arg);
    await settle();
    steps.push({ label, s: await state() });
  };

  await record("add box (feature)", () =>
    window.cad.store.mutate("ボックス追加", (d) => {
      d.params.push({ name: "bx", expr: "20", unit: "mm", kind: "model", owner: "bx1" }, { name: "bh", expr: "10", unit: "mm", kind: "model", owner: "bx1" });
      d.features.splice(d.endOfPart, 0, { id: "bx1", type: "box", name: "直方体1", plane: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 1, 0] }, center: [100, 0], a: "bx", b: "bx", c: "bh", op: "new" });
      d.endOfPart++;
    }),
  );
  check("box adds a body and 4000 mm³", steps[1].s.bodies === steps[0].s.bodies + 1 && steps[1].s.v - steps[0].s.v === 4000, JSON.stringify(steps[1].s));
  await record("hide the box (view)", () => window.cad.viewCtx.hide([`b${window.cad.bodies.length - 1}`]));
  check("box hidden", steps[2].s.hidden === `b${steps[2].s.bodies - 1}` && steps[2].s.on.endsWith("false"), JSON.stringify(steps[2].s));
  await record("colour the plate (view)", () => window.cad.viewCtx.setColor(["b0"], "#ff0000"));
  check("plate coloured", steps[3].s.colors === "b0");
  await record("measure note", () =>
    window.cad.store.mutate("測定注記を追加", (d) => (d.measureNotes ??= []).push({ id: "mn-e2e", name: "距離 1", kind: "distance", value: 10, refs: [], points: [[0, 0, 0], [10, 0, 0]], created: new Date().toISOString() })),
  );
  check("note added", steps[4].s.notes === 1);
  await record("edit box size (feature)", () => window.cad.store.mutate("p", (d) => (d.params.find((x) => x.name === "bx").expr = "30")));
  check("box resized (+5000 mm³)", steps[5].s.v - steps[4].s.v === 5000, `${steps[5].s.v - steps[4].s.v}`);
  check("history holds 5 steps (2 view + 3 document)", (await page.evaluate(() => window.cad.store.history.labels().slice(-5).join("|"))) === "ボックス追加|非表示|色を変える|測定注記を追加|p");

  const n = steps.length - 1;
  for (let i = n - 1; i >= 0; i--) {
    await key("Control+z");
    const s = await state();
    check(`Ctrl+Z → ${steps[i].label}`, same(s, steps[i].s), JSON.stringify(s));
  }
  check("nothing left to undo", !(await page.evaluate(() => window.cad.store.canUndo())));
  for (let i = 1; i <= n; i++) {
    await key("Control+y");
    const s = await state();
    check(`Ctrl+Y → ${steps[i].label}`, same(s, steps[i].s), JSON.stringify(s));
  }
  // back and forth across the view / document boundary
  for (const [k, i] of [["Control+z", 4], ["Control+z", 3], ["Control+y", 4], ["Control+z", 3], ["Control+z", 2], ["Control+z", 1], ["Control+y", 2], ["Control+y", 3]]) {
    await key(k);
    const s = await state();
    check(`${k === "Control+z" ? "undo" : "redo"} → ${steps[i].label}`, same(s, steps[i].s), JSON.stringify(s));
  }
  // a new edit after undo drops the redo steps
  await record("new edit", () => window.cad.store.mutate("p2", (d) => (d.params.find((x) => x.name === "bh").expr = "20")));
  check("redo cleared by a new edit", !(await page.evaluate(() => window.cad.store.canRedo())));
  check("file marked modified", await page.evaluate(() => window.cad.store.dirty));
} catch (e) {
  check("run", false, e.message);
} finally {
  check("no page errors", errors.length === 0, errors.join("; "));
  await browser.close();
  await server.close();
}
console.log(failed ? `${failed} check(s) failed` : "all undo checks passed");
process.exit(failed ? 1 : 0);
