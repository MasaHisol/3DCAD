// Drawing view benchmark (stage 4 #6): runs tests/bench-drawing.test.ts in vitest.
import { spawnSync } from "node:child_process";

const r = spawnSync("npx", ["vitest", "run", "tests/bench-drawing.test.ts", "--silent=false"], {
  stdio: "inherit",
  env: { ...process.env, BENCH: "1" },
});
process.exit(r.status ?? 1);
