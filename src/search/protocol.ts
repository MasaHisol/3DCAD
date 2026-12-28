// 検索ワーカーとのメッセージ (構造化複製できる平らなデータだけ)。
import type { DocType, SearchDoc } from "./engine";
import type { TextFormula } from "./corpus";
import type { RawSources } from "./sources";

export type SearchRequest =
  | { id: number; kind: "init"; src: RawSources }
  | { id: number; kind: "search"; q: string; types?: DocType[]; limit?: number }
  | { id: number; kind: "termLinks" }
  | { id: number; kind: "textFormulas" };

export interface HitDto {
  doc: SearchDoc;
  score: number;
  snippet: string;
}

export type SearchResponse =
  | { id: number; kind: "init" }
  | { id: number; kind: "search"; hits: HitDto[]; ms: number; size: number }
  | { id: number; kind: "termLinks"; links: Record<string, string[]> }
  | { id: number; kind: "textFormulas"; formulas: TextFormula[] }
  | { id: number; kind: "error"; message: string };
