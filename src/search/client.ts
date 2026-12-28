// 検索ワーカーの窓口。初めて使うときにワーカーを起動する (起動時の読み込みはゼロ)。
import type { DocType } from "./engine";
import type { TextFormula } from "./corpus";
import type { HitDto, SearchRequest, SearchResponse } from "./protocol";

type Pending = (r: SearchResponse) => void;
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, Pending>();

type Req = SearchRequest extends infer T ? (T extends SearchRequest ? Omit<T, "id"> : never) : never;

let ready: Promise<unknown> | null = null;

async function ask(req: Req): Promise<SearchResponse> {
  // the texts come from this side (already-loaded chunks), the worker only indexes them
  await (ready ??= import("./sources").then((m) => send({ kind: "init", src: m.rawSources() })));
  return send(req);
}

function send(req: Req): Promise<SearchResponse> {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<SearchResponse>) => {
      const p = pending.get(e.data.id);
      pending.delete(e.data.id);
      p?.(e.data);
    };
  }
  const id = ++seq;
  return new Promise((res) => {
    pending.set(id, res);
    worker!.postMessage({ ...req, id } as SearchRequest);
  });
}

export interface SearchResult {
  hits: HitDto[];
  ms: number;
  size: number;
}

export async function searchAll(q: string, types?: DocType[], limit = 60): Promise<SearchResult> {
  const r = await ask({ kind: "search", q, types, limit });
  if (r.kind !== "search") throw new Error(r.kind === "error" ? r.message : "unexpected response");
  return { hits: r.hits, ms: r.ms, size: r.size };
}

let links: Promise<Record<string, string[]>> | null = null;
export function termLinks(): Promise<Record<string, string[]>> {
  return (links ??= ask({ kind: "termLinks" }).then((r) => (r.kind === "termLinks" ? r.links : {})));
}

let formulas: Promise<TextFormula[]> | null = null;
export function textFormulas(): Promise<TextFormula[]> {
  return (formulas ??= ask({ kind: "textFormulas" }).then((r) => (r.kind === "textFormulas" ? r.formulas : [])));
}
