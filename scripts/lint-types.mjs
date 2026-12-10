// Type-strictness guard (stage 2.5 M1), run as `npm run lint`.
//
// typescript-eslint does not support the TypeScript 7 compiler used here, so this
// small scanner enforces the two rules that matter for M1 without a type checker:
//   1. no explicit `any` in type positions (`: any`, `as any`, `any[]`, `<any>`, ...)
//   2. no `@ts-ignore`, and `@ts-expect-error` only with a reason after it
// A justified exception carries `// lint-allow-any: <reason>` on the same or the
// previous line. Comments and string / template literals are ignored.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";

const ROOTS = ["src", "tests"];
// fileURLToPath, not .pathname: on Windows .pathname gives "/D:/..." which breaks path joins
const root = fileURLToPath(new URL("..", import.meta.url));

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.(ts|tsx|mts|cts)$/.test(e.name) ? [join(dir, e.name)] : [],
  );

/** Blanks comments and string / template literals (keeping line breaks), returns code and the comments per line. */
function split(src) {
  let code = "";
  const comments = new Map();
  const note = (line, text) => comments.set(line, (comments.get(line) ?? "") + text);
  let line = 1;
  const blank = (s) => s.replace(/[^\n]/g, " ");
  for (let i = 0; i < src.length; ) {
    const c = src[i], n = src[i + 1];
    let j = i;
    if (c === "/" && n === "/") {
      while (j < src.length && src[j] !== "\n") j++;
      note(line, src.slice(i, j));
      code += blank(src.slice(i, j));
    } else if (c === "/" && n === "*") {
      j = src.indexOf("*/", i + 2);
      j = j < 0 ? src.length : j + 2;
      const text = src.slice(i, j);
      text.split("\n").forEach((t, k) => note(line + k, t));
      code += blank(text);
    } else if (c === '"' || c === "'" || c === "`") {
      j = i + 1;
      while (j < src.length && src[j] !== c && !(c !== "`" && src[j] === "\n")) j += src[j] === "\\" ? 2 : 1;
      j = Math.min(j + 1, src.length);
      code += c + blank(src.slice(i + 1, j - 1)) + c;
    } else {
      j = i + 1;
      code += c;
    }
    for (let k = i; k < j; k++) if (src[k] === "\n") line++;
    i = j;
  }
  return { code, comments };
}

const ANY = [
  /(?::|\bas\b|<|\||&|=>|\bextends\b|\bkeyof\b)\s*any\b/,
  /\bany\s*(?:\[\s*\]|>)/,
  /\btype\s+\w+(?:<[^>]*>)?\s*=\s*any\b/,
];

const problems = [];
for (const f of ROOTS.flatMap((r) => files(join(root, r)))) {
  const { code, comments } = split(readFileSync(f, "utf8"));
  const allowed = (l) => /lint-allow-any:\s*\S/.test(comments.get(l) ?? "") || /lint-allow-any:\s*\S/.test(comments.get(l - 1) ?? "");
  code.split("\n").forEach((text, k) => {
    const l = k + 1;
    if (ANY.some((re) => re.test(text)) && !allowed(l)) problems.push(`${relative(root, f)}:${l}  explicit \`any\` (use a real type, or \`unknown\` + a type guard)`);
    const c = comments.get(l) ?? "";
    if (/@ts-ignore/.test(c)) problems.push(`${relative(root, f)}:${l}  @ts-ignore is not allowed (use @ts-expect-error with a reason)`);
    if (/@ts-expect-error(?!\s*[-:—]?\s*\w)/.test(c)) problems.push(`${relative(root, f)}:${l}  @ts-expect-error needs a reason`);
  });
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} problem(s)`);
  process.exit(1);
}
console.log("lint: no explicit any, no unexplained ts suppressions");
