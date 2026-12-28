// 検索ワーカー: 初めての要求で本文を読み込み索引を作り、以後の検索に答える (画面を止めない)。
import { buildCorpus } from "./corpus";
import type { SearchRequest, SearchResponse } from "./protocol";
import type { RawSources } from "./sources";

let src: RawSources | null = null;

const post = (m: SearchResponse) => (self as unknown as { postMessage(m: SearchResponse): void }).postMessage(m);

self.onmessage = (e: MessageEvent<SearchRequest>) => {
  const r = e.data;
  try {
    if (r.kind === "init") {
      src = r.src;
      return post({ id: r.id, kind: "init" });
    }
    if (!src) throw new Error("search worker: no sources");
    const c = buildCorpus(src);
    if (r.kind === "search") {
      const t0 = performance.now();
      const hits = c.index.search(r.q, { types: r.types, limit: r.limit });
      post({ id: r.id, kind: "search", hits, ms: performance.now() - t0, size: c.index.size });
    } else if (r.kind === "termLinks") post({ id: r.id, kind: "termLinks", links: Object.fromEntries(c.glossary.map((t) => [t.id, t.chapters])) });
    else post({ id: r.id, kind: "textFormulas", formulas: c.textFormulas });
  } catch (err) {
    post({ id: r.id, kind: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
