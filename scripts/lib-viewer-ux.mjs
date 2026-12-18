// Shared helpers of scripts/bench-viewer-ux.mjs and scripts/e2e-viewer-ux.mjs:
// a viewer-mode page with a long-task recorder, generated assembly fixtures and
// interaction measurements (orbit / zoom / pan frame times, pick latency).
import { readFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright";

export async function startViewer(port) {
  const server = await preview({ preview: { port, strictPort: true }, logLevel: "error" });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--enable-precise-memory-info", "--js-flags=--expose-gc"],
  });
  const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const url = `http://localhost:${port}/`;
  await page.goto(url);
  await page.evaluate(async () => {
    localStorage.clear();
    await new Promise((r) => {
      const q = indexedDB.deleteDatabase("3dcad");
      q.onsuccess = q.onerror = q.onblocked = () => r();
    });
  });
  await page.addInitScript(() => {
    window.__longtasks = [];
    try {
      new PerformanceObserver((l) => {
        for (const e of l.getEntries()) window.__longtasks.push({ start: e.startTime, dur: e.duration });
      }).observe({ type: "longtask", buffered: true });
    } catch {
      /* no long task API */
    }
  });
  await page.goto(url + "?viewer=1");
  await page.waitForFunction(() => window.cad);
  await page.evaluate(() => window.cad.vp.backendReady);
  const close = async () => {
    await browser.close();
    await server.close();
  };
  return { page, errors, close, url };
}

export const fixtureB64 = (name) => readFileSync(new URL(`../tests/fixtures/${name}`, import.meta.url)).toString("base64");

/** Builds an assembly document of `brackets` + `pins` instances from the sample assembly (kept in window.__docs[name]). */
export async function makeAssembly(page, name, brackets, pins, variants = 6) {
  await page.evaluate(
    async ([name, B, P, V]) => {
      const cad = window.cad;
      if (!window.__sample) {
        await cad.loadSampleAssembly();
        const t0 = performance.now();
        while (cad.asm.bodyMap.length < 3 && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 100));
        window.__sample = structuredClone(cad.asm.doc);
      }
      const s = window.__sample;
      const bracket = s.parts.find((p) => p.id === "p-bracket"), pin = s.parts.find((p) => p.id === "p-pin");
      const parts = [], components = [];
      for (let k = 0; k < V; k++)
        for (const [base, tag] of [[bracket, "b"], [pin, "p"]]) {
          const doc = structuredClone(base.doc);
          doc.params = [...(doc.params ?? []), { name: `ux_${tag}${k}`, expr: String(k + 1) }];
          parts.push({ id: `${tag}${k}`, name: `${base.name}-${k}`, kind: "part", doc });
        }
      const place = (n, tag, spacing, z0) => {
        const side = Math.ceil(Math.sqrt(n));
        for (let i = 0; i < n; i++) {
          const x = (i % side) * spacing, y = Math.floor(i / side) * spacing;
          const a = (i * 0.37) % (2 * Math.PI), c = Math.cos(a), sn = Math.sin(a);
          components.push({ id: `${tag}c${i}`, name: `${tag === "b" ? "ブラケット" : "ピン"}:${i}`, partId: `${tag}${i % V}`, matrix: [c, sn, 0, 0, -sn, c, 0, 0, 0, 0, 1, 0, x, y, z0, 1], grounded: true });
        }
      };
      place(B, "b", 220, 0);
      place(P, "p", 70, 200);
      window.__docs = window.__docs ?? {};
      window.__docs[name] = { ...s, name, parts, components, constraints: [], patterns: [] };
    },
    [name, brackets, pins, variants],
  );
}

/** Opens a generated assembly (or a fixture when `b64` is given) through the viewer; returns time to first visible model / interactive and long tasks. */
export async function openTimed(page, name, n, b64) {
  return page.evaluate(
    async ([name, n, b64]) => {
      const cad = window.cad;
      const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      const file = b64
        ? new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name)
        : new File([JSON.stringify(window.__docs[name])], name + ".3dca");
      const lt0 = window.__longtasks.length;
      const t0 = performance.now();
      let firstVisible = 0;
      const p = cad.viewer.open(file);
      // frame-time probe: the page keeps painting while it loads
      for (;;) {
        await frame();
        const vis = cad.vp.bodies.length > 0 || cad.vp.proxied.size > 0;
        if (vis && !firstVisible) firstVisible = performance.now() - t0;
        const loading = cad.env === "assembly" && (cad.asm.loading || cad.asm.bodyMap.length < n);
        if (vis && !loading && !document.querySelector(".busy.show")) break;
        if (performance.now() - t0 > 600000) throw new Error("open timeout");
      }
      await p;
      const interactive = performance.now() - t0;
      const lts = window.__longtasks.slice(lt0).filter((e) => e.start >= t0 - 5);
      return { firstVisibleMs: Math.round(firstVisible), interactiveMs: Math.round(interactive), bodies: cad.vp.bodies.length, longTasks: lts.length, maxLongTaskMs: Math.round(Math.max(0, ...lts.map((e) => e.dur))) };
    },
    [name, n, b64 ?? null],
  );
}

const pct = (a, p) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

/** Records rAF frame times and long tasks while `drive` runs. */
export async function measureFrames(page, drive) {
  await page.evaluate(() => {
    window.__ft = [];
    window.__ftOn = true;
    window.__lt0 = window.__longtasks.length;
    window.__ftStart = performance.now();
    let last = performance.now();
    const loop = (t) => {
      if (!window.__ftOn) return;
      window.__ft.push(t - last);
      last = t;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame((t) => ((last = t), requestAnimationFrame(loop)));
  });
  await drive();
  const r = await page.evaluate(() => {
    window.__ftOn = false;
    const lts = window.__longtasks.slice(window.__lt0).filter((e) => e.start >= window.__ftStart);
    return { ft: window.__ft, lts };
  });
  const ft = r.ft.slice(1);
  return { frames: ft.length, p50: +pct(ft, 50).toFixed(1), p95: +pct(ft, 95).toFixed(1), longTasks: r.lts.length, maxLongTaskMs: Math.round(Math.max(0, ...r.lts.map((e) => e.dur))) };
}

export async function canvasCenter(page) {
  return page.evaluate(() => {
    const r = window.cad.vp.renderer.domElement.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
}

export async function orbitDrag(page, steps = 40) {
  const c = await canvasCenter(page);
  await page.keyboard.down("Alt");
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  for (let i = 0; i < steps; i++) await page.mouse.move(c.x + 6 * i, c.y + 2 * i);
  await page.mouse.up();
  await page.keyboard.up("Alt");
}
export async function wheelZoom(page, steps = 20) {
  const c = await canvasCenter(page);
  await page.mouse.move(c.x + 50, c.y - 30);
  for (let i = 0; i < steps; i++) await page.mouse.wheel(0, i < steps / 2 ? -100 : 100);
}
export async function panDrag(page, steps = 30) {
  const c = await canvasCenter(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ button: "middle" });
  for (let i = 0; i < steps; i++) await page.mouse.move(c.x + 4 * i, c.y - 3 * i);
  await page.mouse.up({ button: "middle" });
}

/** Pick latency (vp.pick) and hover latency (pointer move → hover highlight) at body centres. */
export async function pickLatency(page) {
  return page.evaluate(() => {
    const vp = window.cad.vp;
    const pts = [];
    for (let k = 0; k < 30; k++) {
      const b = vp.bodies[Math.floor((k * vp.bodies.length) / 30)];
      if (!b) break;
      const c = b.mesh.geometry.boundingSphere.center.clone();
      if (b.matrix) c.applyMatrix4(b.matrix);
      const s = vp.toScreen(c);
      pts.push({ clientX: s.x, clientY: s.y });
    }
    const pass = () => {
      const t = performance.now();
      for (const p of pts) vp.pick(p);
      return (performance.now() - t) / Math.max(1, pts.length);
    };
    pass();
    return +pass().toFixed(2);
  });
}

export async function heapMB(page) {
  return page.evaluate(() => {
    window.gc?.();
    return Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576);
  });
}

export { pct };
