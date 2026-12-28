// 全文検索エンジン: 文字 bigram の転置索引と BM25F 風の順位付け (DOM なし、テスト可能)。
// 題名 > 見出し > 本文 の重みで採点し、語句がそのまま含まれる文書を上位にする。
import { charClass, normalize, normalizeWithMap, queryWords, tokenize } from "./normalize";

export type DocType = "textbook" | "lesson" | "exercise" | "help" | "glossary" | "formula";

export const DOC_TYPE_LABEL: Record<DocType, string> = {
  textbook: "座学テキスト",
  lesson: "レッスン",
  exercise: "演習",
  help: "コマンド・ヘルプ",
  glossary: "用語集",
  formula: "公式集",
};

export interface SearchDoc {
  /** Unique within its type (chapter id, lesson id, help id, term …). */
  id: string;
  type: DocType;
  title: string;
  /** Section headings, aliases or keywords (plain text). */
  headings?: string;
  /** Plain text body. */
  body: string;
  /** Breadcrumb shown with the result (part, category …). */
  sub?: string;
}

export interface SearchHit {
  doc: SearchDoc;
  score: number;
  /** HTML: escaped text with <mark> around the matches. */
  snippet: string;
}

export interface SearchOptions {
  types?: DocType[];
  limit?: number;
}

const FIELDS = 3;
const WEIGHT = [6, 2.5, 1];
const B = [0.3, 0.5, 0.75];
const K1 = 1.2;

interface Posting {
  docs: number[];
  /** tf per field, FIELDS entries per doc. */
  tf: number[];
}

export const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export class SearchIndex {
  readonly docs: SearchDoc[];
  private post = new Map<string, Posting>();
  private len: Float64Array;
  private avg = [1, 1, 1];
  private normTitle: string[] = [];
  private normHead: string[] = [];
  private normBody: string[] = [];
  private vocabLatin: string[] = [];
  private vocabJa: string[] = [];

  constructor(docs: SearchDoc[]) {
    this.docs = docs;
    this.len = new Float64Array(docs.length * FIELDS);
    const sums = [0, 0, 0];
    docs.forEach((d, di) => {
      const texts = [normalize(d.title), normalize(d.headings ?? ""), normalize(d.body)];
      this.normTitle.push(texts[0]);
      this.normHead.push(texts[1]);
      this.normBody.push(texts[2]);
      for (let f = 0; f < FIELDS; f++) {
        const toks = tokenize(texts[f]);
        this.len[di * FIELDS + f] = toks.length;
        sums[f] += toks.length;
        for (const t of toks) {
          let p = this.post.get(t);
          if (!p) this.post.set(t, (p = { docs: [], tf: [] }));
          if (p.docs[p.docs.length - 1] !== di) {
            p.docs.push(di);
            p.tf.push(0, 0, 0);
          }
          p.tf[p.tf.length - FIELDS + f]++;
        }
      }
    });
    this.avg = sums.map((s) => Math.max(1, s / Math.max(1, docs.length)));
    for (const k of this.post.keys()) (charClass(k[0]) === 2 ? this.vocabLatin : this.vocabJa).push(k);
  }

  get size() {
    return this.docs.length;
  }

  /** Tokens a query word expands to: exact token, or vocabulary entries it prefixes (latin words, single kanji). */
  private expand(tok: string): string[] {
    const isLatin = charClass(tok[0]) === 2;
    const exact = this.post.has(tok) ? [tok] : [];
    if (isLatin && tok.length >= 2) {
      const more = this.vocabLatin.filter((v) => v !== tok && v.startsWith(tok)).slice(0, 40);
      return [...exact, ...more];
    }
    if (!isLatin && tok.length === 1) return [...exact, ...this.vocabJa.filter((v) => v.length === 2 && v.includes(tok)).slice(0, 200)];
    return exact;
  }

  /** Per-doc BM25F score of one query token group (union of expanded tokens). */
  private scoreGroup(group: string[], acc: Map<number, number>) {
    const N = this.docs.length;
    for (const t of group) {
      const p = this.post.get(t)!;
      const idf = Math.log(1 + (N - p.docs.length + 0.5) / (p.docs.length + 0.5));
      const exact = t === group[0] ? 1 : 0.6;
      for (let i = 0; i < p.docs.length; i++) {
        const di = p.docs[i];
        let tf = 0;
        for (let f = 0; f < FIELDS; f++) {
          const raw = p.tf[i * FIELDS + f];
          if (raw) tf += (WEIGHT[f] * raw) / (1 - B[f] + (B[f] * this.len[di * FIELDS + f]) / this.avg[f]);
        }
        const s = (idf * exact * tf) / (K1 + tf);
        acc.set(di, Math.max(acc.get(di) ?? 0, s));
      }
    }
  }

  search(query: string, opt: SearchOptions = {}): SearchHit[] {
    const words = queryWords(query);
    if (!words.length) return [];
    const types = opt.types?.length ? new Set(opt.types) : null;
    const groups: string[][] = [];
    for (const w of words) for (const t of tokenize(w)) groups.push(this.expand(t));
    if (!groups.length || groups.some((g) => !g.length)) return [];
    // AND over groups: start from the rarest
    let total: Map<number, number> | null = null;
    for (const g of groups) {
      const acc = new Map<number, number>();
      this.scoreGroup(g, acc);
      if (!total) total = acc;
      else {
        const next = new Map<number, number>();
        for (const [di, s] of acc) {
          const prev: number | undefined = total.get(di);
          if (prev !== undefined) next.set(di, prev + s);
        }
        total = next;
      }
      if (!total.size) return [];
    }
    const out: [number, number][] = [];
    for (const [di, s0] of total!) {
      if (types && !types.has(this.docs[di].type)) continue;
      let s = s0;
      // phrase bonuses: every word appears verbatim (bigrams alone allow scattered matches)
      let phrase = true;
      for (const w of words) {
        const t = this.normTitle[di];
        if (t === w) s += 12;
        else if (t.startsWith(w)) s += 7;
        else if (t.includes(w)) s += 5;
        else if (this.normHead[di].includes(w)) s += 2;
        else if (!this.normBody[di].includes(w)) phrase = false;
      }
      if (!phrase) s *= 0.35;
      out.push([di, s]);
    }
    out.sort((a, b) => b[1] - a[1]);
    return out.slice(0, opt.limit ?? 50).map(([di, score]) => ({ doc: this.docs[di], score, snippet: snippet(this.docs[di], words) }));
  }
}

/** Snippet around the first match of the query words in the body (or the title), matches marked. */
export function snippet(doc: SearchDoc, words: string[], width = 90): string {
  const src = doc.body || doc.title;
  const { text, map } = normalizeWithMap(src);
  let at = -1;
  for (const w of words) {
    const i = text.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) {
    // scattered bigram match: show where the first bigram occurs
    for (const w of words) {
      const t = tokenize(w)[0];
      const i = t ? text.indexOf(t) : -1;
      if (i >= 0) {
        at = i;
        break;
      }
    }
  }
  const start = at < 0 ? 0 : Math.max(0, map[at] - Math.floor(width / 3));
  const end = Math.min(src.length, start + width);
  return (start > 0 ? "…" : "") + highlight(src.slice(start, end), words) + (end < src.length ? "…" : "");
}

/** Escape `s` and wrap every (normalised) occurrence of a query word in <mark>. */
export function highlight(s: string, words: string[]): string {
  const { text, map } = normalizeWithMap(s);
  const marks: [number, number][] = [];
  for (const w of words) {
    let i = text.indexOf(w);
    while (i >= 0 && w) {
      marks.push([map[i], map[i + w.length]]);
      i = text.indexOf(w, i + w.length);
    }
  }
  marks.sort((a, b) => a[0] - b[0]);
  let out = "";
  let pos = 0;
  for (const [a, b] of marks) {
    if (a < pos) continue;
    out += escHtml(s.slice(pos, a)) + "<mark>" + escHtml(s.slice(a, b)) + "</mark>";
    pos = b;
  }
  return out + escHtml(s.slice(pos));
}

/** HTML → plain text (tags removed, TeX commands dropped, entities decoded). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\(?:text|mathrm|mathbf|operatorname)\{([^}]*)\}/g, " $1 ")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}^_]/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}
