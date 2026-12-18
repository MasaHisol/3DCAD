// CI performance & size record (段階 2.5 M3). Run after `npm run build`:
//   node scripts/perf-report.mjs [--out=perf-report.json] [--skip-bench]
// Measures dist/ asset sizes and runs bench-startup, bench-view and bench-rebuild,
// writes a JSON report, appends a Markdown table to $GITHUB_STEP_SUMMARY and compares
// with perf-budget.json: size budgets fail (exit 1), timing budgets only warn.
import { readFileSync, writeFileSync, readdirSync, statSync, appendFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

const arg = (n, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${n}=`));
  return a ? a.slice(n.length + 3) : d;
};
const outFile = arg("out", "perf-report.json");
const skipBench = process.argv.includes("--skip-bench");
const budget = JSON.parse(readFileSync(new URL("../perf-budget.json", import.meta.url), "utf8"));

// ---- sizes
function walk(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [{ path: p.replace(/\\/g, "/"), bytes: statSync(p).size }];
  });
}
const files = walk("dist");
const sum = (fs) => fs.reduce((s, f) => s + f.bytes, 0);
const size = {
  totalBytes: sum(files),
  jsBytes: sum(files.filter((f) => f.path.endsWith(".js"))),
  wasmBytes: sum(files.filter((f) => f.path.endsWith(".wasm"))),
  mainChunkBytes: sum(files.filter((f) => /\/assets\/main-[^/]*\.js$/.test(f.path))),
};
const largest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 10);

// ---- benchmarks (each failure only warns; missing values show up as "missing")
function run(args, env = {}) {
  const r = spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 << 20 });
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  if (r.status !== 0) console.log(`::warning::${args[0]} exited with ${r.status}`);
  return r.stdout || "";
}
const timing = {};
if (!skipBench) {
  const b = budget.bench || {};
  const s = run(["scripts/bench-startup.mjs"], { RUNS: String(b.startupRuns ?? 3) });
  for (const m of s.matchAll(/^\s*(normal|viewer)\s+app ready\s+(\d+) ms\s+first rendered model\s+(\d+) ms\s+JS (\d+) files \/ (\d+) KB/gm)) {
    timing[`startup.${m[1]}.appReadyMs`] = +m[2];
    timing[`startup.${m[1]}.modelMs`] = +m[3];
    timing[`startup.${m[1]}.jsKB`] = +m[5];
  }
  const jf = join(mkdtempSync(join(tmpdir(), "perf-")), "view.json");
  run(["scripts/bench-view.mjs", ...(b.viewArgs || []), `--json=${jf}`]);
  try {
    const v = JSON.parse(readFileSync(jf, "utf8"));
    for (const k of ["coldOpenMs", "warmOpenMs", "orbitFps", "drawCalls", "triangles", "pickMs", "pageErrors"]) timing[`view.${k}`] = v[k];
  } catch {
    console.log("::warning::bench-view produced no JSON");
  }
  const r = run(["scripts/bench-rebuild.mjs", String(b.rebuildFeatures ?? "30")]);
  for (const m of r.matchAll(/^ {2}(\S.*?)\s+(\d+) ms$/gm)) timing[`rebuild.${m[1]}`] = +m[2];
}

// ---- budgets
const rows = [], failures = [], warnings = [];
for (const [k, lim] of Object.entries(budget.size)) {
  const max = lim * (1 + budget.sizeTolerance), v = size[k];
  const ok = v <= max;
  rows.push([`size.${k}`, v, lim, ok ? "ok" : "FAIL"]);
  if (!ok) failures.push(`size.${k} = ${v} > ${Math.round(max)} (budget ${lim} + ${budget.sizeTolerance * 100}%)`);
}
if (!skipBench)
  for (const [k, lim] of Object.entries(budget.timing)) {
    const v = timing[k];
    const isMin = typeof lim === "object";
    if (v == null) {
      rows.push([k, "-", isMin ? `≥ ${lim.min}` : lim, "missing"]);
      warnings.push(`${k}: not measured`);
      continue;
    }
    const ok = isMin ? v >= lim.min / (1 + budget.timingTolerance) : v <= lim * (1 + budget.timingTolerance);
    rows.push([k, v, isMin ? `≥ ${lim.min}` : lim, ok ? "ok" : "warn"]);
    if (!ok) warnings.push(`${k} = ${v} (budget ${JSON.stringify(lim)}, tolerance ${budget.timingTolerance * 100}%)`);
  }

const report = { date: new Date().toISOString(), sha: process.env.GITHUB_SHA ?? null, runner: process.env.RUNNER_OS ?? process.platform, size, largest, timing, failures, warnings };
writeFileSync(outFile, JSON.stringify(report, null, 2));

const md = [
  "## Performance & size",
  "",
  "| metric | value | budget | status |",
  "|---|---:|---:|---|",
  ...rows.map((r) => `| ${r.join(" | ")} |`),
  "",
  "<details><summary>All timings</summary>\n",
  "| metric | value |",
  "|---|---:|",
  ...Object.entries(timing).map(([k, v]) => `| ${k} | ${v} |`),
  "\n</details>",
  "",
  "<details><summary>Largest files</summary>\n",
  ...largest.map((f) => `- ${f.path}: ${(f.bytes / 1048576).toFixed(2)} MiB`),
  "\n</details>",
].join("\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
console.log(md);
for (const w of warnings) console.log(`::warning::${w}`);
for (const f of failures) console.log(`::error::${f}`);
process.exit(failures.length ? 1 : 0);
