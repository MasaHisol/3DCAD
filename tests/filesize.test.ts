// Stage 2.5 R1: the application core stays split into parts of a readable size.
// app.ts, viewer/viewport.ts and every command module must not grow back beyond the limit.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MAX_LINES = 800;

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith(".ts") ? [join(dir, e.name)] : []));

const lineCount = (f: string) => readFileSync(f, "utf8").replace(/\n$/, "").split("\n").length;

describe("file size limits", () => {
  for (const f of ["src/app.ts", "src/viewer/viewport.ts", ...files("src/commands")]) {
    it(`${f} has at most ${MAX_LINES} lines`, () => {
      expect(lineCount(f)).toBeLessThanOrEqual(MAX_LINES);
    });
  }
});
