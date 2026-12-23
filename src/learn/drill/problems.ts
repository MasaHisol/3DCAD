// 検図ドリル: drawings with seeded mistakes. The answer key is whatever the
// JIS / ISO checker finds on the seeded drawing, so the drill and the
// checker in the drawing environment always agree.

import { checkSheet, type CheckCat, type Finding } from "../../drawing/check/rules";
import { plateDrawing, seed, type CheckFixture } from "../../drawing/check/sample";

export interface DrillProblem {
  id: string;
  title: string;
  level: 1 | 2 | 3;
  brief: string;
  cats: CheckCat[];
}

export const DRILLS: DrillProblem[] = [
  { id: "drill-1", title: "検図ドリル 1 — 線と表題欄", level: 1, brief: "取付板の部品図です。線の種類・重複寸法・表題欄に誤りがあります。", cats: ["linetype", "duplicate", "title"] },
  { id: "drill-2", title: "検図ドリル 2 — 寸法と公差", level: 2, brief: "寸法の記入漏れ、公差の指示漏れ、文字の重なりを探してください。", cats: ["missing", "tolerance", "overlap"] },
  { id: "drill-3", title: "検図ドリル 3 — 総仕上げ", level: 3, brief: "6 種類の誤り (線・重複・不足・公差・表題欄・重なり) がすべて含まれています。", cats: ["linetype", "duplicate", "missing", "tolerance", "title", "overlap"] },
];

/** The drawing shown for a problem. */
export function drillDrawing(p: DrillProblem): CheckFixture {
  return seed(plateDrawing(), p.cats);
}

/** Checker findings of the problem (the answer key). */
export function drillFindings(p: DrillProblem): Finding[] {
  return checkSheet(drillDrawing(p));
}

/** Elements the learner has to mark (anno / view ids, "__title"). */
export function drillTargets(p: DrillProblem): Set<string> {
  return new Set(drillFindings(p).flatMap((f) => (f.target ? [f.target] : [])));
}

export interface DrillScore {
  hit: number;
  wrong: number;
  total: number;
  /** 0–100: (correct − wrong marks) / mistakes. */
  score: number;
  missed: Finding[];
}

export function scoreDrill(p: DrillProblem, marks: Set<string>): DrillScore {
  const findings = drillFindings(p);
  const targets = drillTargets(p);
  const hit = [...marks].filter((m) => targets.has(m)).length;
  const wrong = marks.size - hit;
  const total = targets.size;
  const score = total ? Math.max(0, Math.round(((hit - wrong) / total) * 100)) : 0;
  return { hit, wrong, total, score, missed: findings.filter((f) => f.target && !marks.has(f.target)) };
}
