// 用語集: 基本語 (glossaryData.ts) と既存の用語をまとめ、用語を使っている章へのリンクを付ける。
// 記事中の用語を見つけて用語集へのリンクにするための照合語 (keys) も作る (DOM なし)。
import type { GlossaryEntry } from "../learn/types";
import { CORE_TERMS } from "./glossaryData";
import { normalize } from "./normalize";
import type { SearchIndex } from "./engine";

export interface Term {
  /** Anchor id (normalised main word). */
  id: string;
  term: string;
  reading: string;
  en: string;
  field: string;
  desc: string;
  /** Other words matching the term (parenthesised parts of the term). */
  aliases: string[];
  /** Textbook chapters that use the term, most relevant first. */
  chapters: string[];
}

/** "ヤング率 (縦弾性係数)" → main "ヤング率", aliases ["縦弾性係数"]. */
export function splitTerm(term: string): { main: string; aliases: string[] } {
  const aliases: string[] = [];
  const main = term
    .replace(/\s*[(（]([^)）]*)[)）]/g, (_m, inner: string) => {
      for (const a of inner.split(/[、,・/]/)) if (a.trim().length >= 2) aliases.push(a.trim());
      return "";
    })
    .trim();
  return { main: main || term, aliases };
}

export const termId = (main: string) => normalize(main).replace(/\s+/g, "-");

export function buildGlossary(extra: GlossaryEntry[]): Term[] {
  const out = new Map<string, Term>();
  for (const [term, reading, en, field, desc] of CORE_TERMS) {
    const { main, aliases } = splitTerm(term);
    out.set(termId(main), { id: termId(main), term, reading, en, field, desc, aliases, chapters: [] });
  }
  for (const g of extra) {
    const { main, aliases } = splitTerm(g.term);
    const id = termId(main);
    const have = out.get(id);
    if (have) {
      have.en ||= g.en ?? "";
      for (const a of aliases) if (!have.aliases.includes(a)) have.aliases.push(a);
      continue;
    }
    out.set(id, { id, term: g.term, reading: g.reading ?? "", en: g.en ?? "", field: "CAD・設計", desc: g.desc, aliases, chapters: [] });
  }
  return [...out.values()].sort((a, b) => (a.reading || a.term).localeCompare(b.reading || b.term, "ja"));
}

/** Fill `chapters` of every term: textbook chapters where the word appears verbatim, best first (max 5). */
export function linkTermsToChapters(terms: Term[], index: SearchIndex) {
  for (const t of terms) {
    const main = splitTerm(t.term).main;
    const hits = index.search(`"${main}"`.replace(/"/g, ""), { types: ["textbook"], limit: 12 });
    const w = normalize(main);
    t.chapters = hits.filter((h) => normalize(h.doc.body).includes(w) || normalize(h.doc.title).includes(w)).slice(0, 5).map((h) => h.doc.id);
  }
}

/** Words to look for in article text → term id. Longest first; words shorter than 2 characters are skipped. */
export function termKeys(terms: Term[]): [string, string][] {
  const keys: [string, string][] = [];
  const seen = new Set<string>();
  for (const t of terms)
    for (const k of [splitTerm(t.term).main, ...t.aliases]) {
      if (k.length < 2 || seen.has(k) || /^[a-z]/.test(k) || /^[\u30a0-\u30ff]{2}$/.test(k)) continue;
      seen.add(k);
      keys.push([k, t.id]);
    }
  return keys.sort((a, b) => b[0].length - a[0].length);
}

/** Regex matching any key (latin keys need word boundaries). */
export function termRegex(keys: [string, string][]): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(keys.map(([k]) => (/^[A-Za-z0-9]/.test(k) ? `(?<![A-Za-z0-9])${esc(k)}(?![A-Za-z0-9])` : esc(k))).join("|"), "g");
}
