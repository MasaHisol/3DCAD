// 検索の対象の本文 (画面側)。座学・レッスン・ヘルプのモジュールは画面とワーカーで
// 別々に同梱されてしまうため、画面側で読み込んだものをワーカーへ渡す。
import { CHAPTERS, PARTS, TEXT_GLOSSARY } from "../textbook/content";
import { CURRICULUM, EXERCISES } from "../learn/curriculum";
import { HELP_PAGES } from "../help/content";

export interface RawSources {
  chapters: typeof CHAPTERS;
  parts: typeof PARTS;
  textGlossary: typeof TEXT_GLOSSARY;
  curriculum: typeof CURRICULUM;
  exercises: typeof EXERCISES;
  help: typeof HELP_PAGES;
}

/** Plain data for the search worker (structured-cloned; functions are dropped). */
export function rawSources(): RawSources {
  const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return plain({ chapters: CHAPTERS, parts: PARTS, textGlossary: TEXT_GLOSSARY, curriculum: CURRICULUM, exercises: EXERCISES, help: HELP_PAGES });
}
