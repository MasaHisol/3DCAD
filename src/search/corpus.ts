// 検索の対象 (座学テキスト・レッスン・演習・ヘルプ・用語・公式) を集めて索引を作る。
// 本文は画面側がすでに読み込んだモジュール (sources.ts) から受け取る: ワーカーに本文を
// もう 1 部同梱しない。索引作りと HTML からの文字の取り出しはワーカーで行う。
import type { RawSources } from "./sources";
import { SearchIndex, htmlToText, type SearchDoc } from "./engine";
import { buildGlossary, linkTermsToChapters, type Term } from "./glossary";
import { FORMULAS, type FormulaField } from "./formulas";

const headingsOf = (html: string) => [...html.matchAll(/<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/g)].map((m) => htmlToText(m[1])).join(" / ");

export interface TextFormula {
  tex: string;
  chapter: string;
  /** Nearest heading above the formula. */
  section: string;
  field: FormulaField | "その他";
}

const PART_FIELD: Record<string, FormulaField> = { mechanics: "材料力学", elements: "機械要素", mechatronics: "駆動・メカトロ" };
const fieldOf = (part: string, chapterId: string, tex: string): FormulaField | "その他" => {
  if (/heat|thermal/.test(chapterId)) return "熱";
  if (/vibration|isolation|resonance/.test(chapterId)) return "振動";
  if (/pneumat|fluid/.test(chapterId)) return "流体";
  if (/toleran|fit/.test(chapterId)) return "公差";
  if (/dfm|machining|press|casting|welding|grinding/.test(chapterId)) return "加工";
  if (PART_FIELD[part]) return PART_FIELD[part];
  return /\\sigma|\\tau|\\delta/.test(tex) ? "材料力学" : "その他";
};

/** Display formulas written in the textbook (<div class="tb-math">), with their chapter and section. */
export function extractTextFormulas(CHAPTERS: RawSources["chapters"]): TextFormula[] {
  const out: TextFormula[] = [];
  for (const c of CHAPTERS) {
    const re = /<h[23][^>]*>([\s\S]*?)<\/h[23]>|<div class="tb-math">([\s\S]*?)<\/div>/g;
    let section = c.title;
    for (const m of c.body.matchAll(re)) {
      if (m[1] !== undefined) section = htmlToText(m[1]);
      else if (m[2] && /[=<>≤≥≈]|\\approx|\\le|\\ge/.test(m[2])) out.push({ tex: m[2].trim(), chapter: c.id, section, field: fieldOf(c.part, c.id, m[2]) });
    }
  }
  return out;
}

export interface Corpus {
  index: SearchIndex;
  glossary: Term[];
  textFormulas: TextFormula[];
  chapterTitle: (id: string) => string | undefined;
}

let cached: Corpus | null = null;

export function buildCorpus(src: RawSources): Corpus {
  if (cached) return cached;
  const { chapters: CHAPTERS, parts: PARTS, textGlossary: TEXT_GLOSSARY, curriculum: CURRICULUM, exercises: EXERCISES, help: HELP_PAGES } = src;
  const docs: SearchDoc[] = [];
  const partTitle = new Map(PARTS.map((p) => [p.id, p.title]));
  for (const c of CHAPTERS)
    docs.push({ id: c.id, type: "textbook", title: c.title, headings: headingsOf(c.body), body: htmlToText(`${c.lead} ${c.body} ${c.points.join(" ")} ${c.exercises.map((e) => `${e.q} ${e.a}`).join(" ")}`), sub: partTitle.get(c.part) });
  for (const ch of CURRICULUM)
    for (const l of ch.lessons)
      docs.push({ id: l.id, type: "lesson", title: `${l.id} ${l.title}`, headings: l.goals.join(" / "), body: htmlToText(`${l.theory} ${l.steps.map((s) => `${s.text} ${s.hint ?? ""}`).join(" ")} ${l.summary.join(" ")}`), sub: ch.title });
  for (const ex of EXERCISES) docs.push({ id: ex.id, type: "exercise", title: ex.title, headings: ex.spec.map((s) => s.join(" ")).join(" / "), body: htmlToText(`${ex.brief} ${ex.tips.join(" ")} ${ex.requirements.map((r) => r.text).join(" ")}`), sub: "総合演習" });
  for (const p of HELP_PAGES) docs.push({ id: p.id, type: "help", title: p.title, headings: [p.cat, ...(p.keywords ?? [])].join(" / "), body: htmlToText(`${p.purpose} ${p.steps.join(" ")} ${(p.tips ?? []).join(" ")}`), sub: p.cat });
  const glossary = buildGlossary(TEXT_GLOSSARY);
  for (const t of glossary) docs.push({ id: t.id, type: "glossary", title: t.term, headings: [t.reading, t.en, ...t.aliases].filter(Boolean).join(" / "), body: t.desc, sub: t.field });
  for (const f of FORMULAS) docs.push({ id: f.id, type: "formula", title: f.name, headings: f.vars.map((x) => `${x.name} ${x.unit}`).join(" / "), body: `${htmlToText(f.tex)} ${f.result.name} ${f.note ?? ""}`, sub: f.field });
  const index = new SearchIndex(docs);
  linkTermsToChapters(glossary, index);
  const titles = new Map(CHAPTERS.map((c) => [c.id, c.title]));
  cached = { index, glossary, textFormulas: extractTextFormulas(CHAPTERS), chapterTitle: (id) => titles.get(id) };
  return cached;
}
