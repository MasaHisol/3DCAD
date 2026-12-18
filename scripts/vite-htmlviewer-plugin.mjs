// Vite plugin: `virtual:htmlviewer-runtime` = the 1-file HTML viewer runtime (src/htmlviewer/main.ts)
// built as one minified IIFE (three.js tree-shaken, no kernel / WASM), deflate-raw compressed and
// base64 encoded, ready to be inlined into exported .html files (src/htmlviewer/payload.ts buildHtml).
import { build } from "vite";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const ID = "virtual:htmlviewer-runtime";

export async function buildHtmlViewerRuntime() {
  const entry = fileURLToPath(new URL("../src/htmlviewer/main.ts", import.meta.url));
  const out = await build({
    configFile: false,
    logLevel: "silent",
    publicDir: false,
    build: {
      write: false,
      target: "es2022",
      minify: true,
      lib: { entry, formats: ["iife"], name: "HtmlViewer", fileName: () => "viewer.js" },
    },
  });
  const res = Array.isArray(out) ? out[0] : out;
  const chunk = res.output.find((o) => o.type === "chunk");
  const code = chunk.code.replace(/<\/script/gi, "<\\/script");
  const z = deflateRawSync(Buffer.from(code), { level: 9 });
  return { code: z.toString("base64"), rawBytes: Buffer.byteLength(code), gzBytes: z.length };
}

export function htmlViewerRuntime() {
  return {
    name: "htmlviewer-runtime",
    resolveId: (id) => (id === ID ? "\0" + ID : null),
    async load(id) {
      if (id !== "\0" + ID) return null;
      const r = await buildHtmlViewerRuntime();
      return `export default ${JSON.stringify(r)};`;
    },
  };
}
