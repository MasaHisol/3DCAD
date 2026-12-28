// 段階 8 コマンド提案: rank the next commands from the selection and the recent command history.
// Rule-based scores (what the selection is) plus local usage statistics (command → next command
// transition counts kept in localStorage). No network, no AI service.

export interface SuggestContext {
  env: "part" | "sketch" | "assembly" | "drawing";
  /** Selected faces by surface type. */
  faces: { planar: number; cylindrical: number; other: number };
  /** Selected edges by curve type. */
  edges: { circular: number; linear: number; other: number };
  vertices: number;
  /** Selected origin / work planes. */
  planes: number;
  /** Types of the features selected in the browser (e.g. "sketch", "extrude"). */
  features: string[];
  /** Entities of the sketch being edited (sketch environment). */
  sketchEntities: number;
  /** Selected sketch entities. */
  sketchSelected: number;
  /** The document has solid bodies. */
  hasModel: boolean;
  /** Components in the assembly. */
  components: number;
  /** The command run last (null: none yet). */
  last: string | null;
}

export interface UsageStats {
  v: 1;
  /** Runs per command. */
  counts: Record<string, number>;
  /** trans[a][b]: times b was run right after a. */
  trans: Record<string, Record<string, number>>;
  last: string | null;
}

export interface Suggestion {
  id: string;
  score: number;
  /** Why it is offered (shown in the tooltip). */
  reason: string;
}

export const emptyStats = (): UsageStats => ({ v: 1, counts: {}, trans: {}, last: null });

export function emptyContext(env: SuggestContext["env"] = "part"): SuggestContext {
  return { env, faces: { planar: 0, cylindrical: 0, other: 0 }, edges: { circular: 0, linear: 0, other: 0 }, vertices: 0, planes: 0, features: [], sketchEntities: 0, sketchSelected: 0, hasModel: false, components: 0, last: null };
}

/** Built-in transitions (typical CAD workflows), used before the user's own history exists. */
export const DEFAULT_TRANSITIONS: Record<string, Record<string, number>> = {
  sketch: { "sk-line": 3, "sk-rect": 3, "sk-circle": 2 },
  "sk-finish": { extrude: 3, revolve: 2, sketch: 1 },
  "sk-line": { "sk-dimension": 2, "sk-line": 1, "sk-trim": 1 },
  "sk-rect": { "sk-dimension": 3, "sk-circle": 1, "sk-finish": 1 },
  "sk-circle": { "sk-dimension": 3, "sk-finish": 1 },
  "sk-dimension": { "sk-finish": 2, "sk-dimension": 1 },
  extrude: { fillet: 2, sketch: 2, chamfer: 1, hole: 1 },
  revolve: { fillet: 1, sketch: 1, circPattern: 1 },
  hole: { circPattern: 2, rectPattern: 1, chamfer: 1 },
  fillet: { chamfer: 1, shell: 1, sketch: 1 },
  chamfer: { fillet: 1, sketch: 1 },
  "asm-place": { "asm-constrain": 3, "asm-place": 1 },
  "asm-constrain": { "asm-constrain": 2, "asm-move": 1 },
};

type Rule = [id: string, score: number, reason: string];

/** Scores from the selection alone. */
export function ruleScores(c: SuggestContext): Rule[] {
  const r: Rule[] = [];
  const add = (id: string, s: number, why: string) => r.push([id, s, why]);
  if (c.env === "sketch") {
    if (c.sketchEntities === 0) add("sk-rect", 1.2, "空のスケッチ"), add("sk-line", 1.1, "空のスケッチ"), add("sk-circle", 1.0, "空のスケッチ");
    else {
      add("sk-dimension", c.sketchSelected ? 1.4 : 1.0, c.sketchSelected ? "選択した図形に寸法" : "形状を寸法で確定");
      if (c.sketchSelected >= 2) add("sk-trim", 0.7, "図形を整理");
      add("sk-finish", 0.9, "スケッチを終えて立体化");
    }
    return r;
  }
  if (c.env === "assembly") {
    if (c.components === 0) add("asm-place", 1.5, "部品がありません");
    else add("asm-constrain", 1.2, "部品の位置を拘束"), add("asm-place", 0.7, "部品を追加"), add("asm-move", 0.5, "部品を動かす");
    return r;
  }
  if (c.env !== "part") return r;
  const f = c.faces, e = c.edges;
  const nothing = !f.planar && !f.cylindrical && !f.other && !e.circular && !e.linear && !e.other && !c.vertices && !c.planes && !c.features.length;
  if (nothing) {
    add("sketch", c.hasModel ? 0.9 : 1.5, c.hasModel ? "新しい形状を描く" : "まずスケッチから");
    if (c.hasModel) add("measure", 0.4, "寸法を確認");
    return r;
  }
  if (f.planar || c.planes) {
    const one = f.planar + c.planes === 1;
    add("sketch", one ? 1.6 : 1.0, "平面にスケッチ");
    if (f.planar) add("pushpull", 1.0, "面を押し引き"), add("shell", 0.8, "面を開けて中空化"), add("hole", 0.7, "平面に穴");
    add("workplane", 0.6, "基準にした作業平面");
  }
  if (f.cylindrical) add("thread", 1.1, "円筒面にねじ"), add("measure", 0.9, "直径を測定"), add("chamfer", 0.5, "円筒の端を面取り");
  if (f.planar + f.cylindrical + f.other >= 2) add("measure", 0.8, "面の間隔を測定");
  if (e.circular) add("fillet", 1.4, "円弧エッジを丸める"), add("chamfer", 1.3, "円弧エッジを面取り");
  if (e.linear || e.other) add("fillet", 1.25, "エッジを丸める"), add("chamfer", 1.2, "エッジを面取り");
  if (e.circular + e.linear + e.other >= 2) add("measure", 0.5, "エッジ間を測定");
  if (c.vertices) add("workplane", 0.8, "点を通る作業平面"), add("measure", 0.7, "点間を測定");
  for (const t of c.features) {
    if (t === "sketch") add("extrude", 1.5, "スケッチを押し出し"), add("revolve", 1.1, "スケッチを回転");
    else add("rectPattern", 0.8, "フィーチャを並べる"), add("circPattern", 0.7, "フィーチャを円形に並べる"), add("mirror", 0.75, "フィーチャをミラー");
  }
  return r;
}

const total = (m: Record<string, number> | undefined) => (m ? Object.values(m).reduce((a, b) => a + b, 0) : 0);

/** Learned score of `id` after `last` (0..3): probability × confidence (full from 3 observations). */
export function learnedScore(stats: UsageStats, last: string | null, id: string): number {
  if (!last) return 0;
  const m = stats.trans[last];
  const n = m?.[id] ?? 0;
  if (!n) return 0;
  return 3 * (n / total(m)) * Math.min(1, n / 3);
}

/**
 * The next commands, best first: rules + built-in workflow priors + learned transitions + a small
 * frequency bonus. Only commands with a positive score and `available` are returned.
 */
export function rankSuggestions(c: SuggestContext, stats: UsageStats, available: (id: string) => boolean, n = 5): Suggestion[] {
  const score = new Map<string, Suggestion>();
  const bump = (id: string, s: number, why: string) => {
    const cur = score.get(id);
    if (cur) {
      cur.score += s;
      if (s > 0.5 && !cur.reason.includes(why)) cur.reason = cur.reason ? `${cur.reason}・${why}` : why;
    } else score.set(id, { id, score: s, reason: why });
  };
  for (const [id, s, why] of ruleScores(c)) bump(id, s, why);
  const prior = c.last ? DEFAULT_TRANSITIONS[c.last] : undefined;
  if (prior) {
    const t = total(prior);
    for (const [id, k] of Object.entries(prior)) bump(id, 0.8 * (k / t), "よく続く操作");
  }
  if (c.last) for (const id of Object.keys(stats.trans[c.last] ?? {})) bump(id, learnedScore(stats, c.last, id), "あなたがよく続ける操作");
  const max = Math.max(1, ...Object.values(stats.counts));
  for (const s of score.values()) s.score += 0.2 * (Math.log1p(stats.counts[s.id] ?? 0) / Math.log1p(max));
  return [...score.values()]
    .filter((s) => s.score > 0.05 && available(s.id))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, n);
}

/** Records that `next` was run (after stats.last). Counts are halved past a cap so new habits win. */
export function recordRun(stats: UsageStats, next: string, cap = 200): UsageStats {
  stats.counts[next] = (stats.counts[next] ?? 0) + 1;
  const prev = stats.last;
  if (prev) {
    const m = (stats.trans[prev] ??= {});
    m[next] = (m[next] ?? 0) + 1;
    if (total(m) > cap) for (const k of Object.keys(m)) if ((m[k] = Math.floor(m[k] / 2)) === 0) delete m[k];
  }
  stats.last = next;
  return stats;
}

/** Checks and repairs stored statistics. */
export function parseStats(v: unknown): UsageStats {
  const s = emptyStats();
  if (!v || typeof v !== "object") return s;
  const o = v as Partial<UsageStats>;
  const nums = (m: unknown) => Object.fromEntries(Object.entries(m && typeof m === "object" ? m : {}).filter(([, x]) => typeof x === "number" && x > 0)) as Record<string, number>;
  s.counts = nums(o.counts);
  for (const [k, m] of Object.entries(o.trans && typeof o.trans === "object" ? o.trans : {})) s.trans[k] = nums(m);
  s.last = typeof o.last === "string" ? o.last : null;
  return s;
}

/**
 * Command search score: text match first (prefix > word > substring > keyword/alias), then usage
 * (suggestion for the current context, frequency). -1: no match.
 */
export function searchScore(o: { label: string; where: string; keywords?: string[]; q: string; aliases?: string[]; usage: number; suggested: number }): number {
  const q = o.q.trim().toLowerCase();
  const l = o.label.toLowerCase();
  let m = 0;
  if (!q) m = 1;
  else if (l.startsWith(q)) m = 4;
  else if (l.includes(q)) m = 3;
  else if (o.aliases?.some((a) => o.label.includes(a))) m = 2.5;
  else if (o.keywords?.some((k) => k.toLowerCase().includes(q))) m = 2.2;
  else if (o.where.toLowerCase().includes(q)) m = 1.5;
  else return -1;
  return m * 10 + Math.min(5, o.suggested * 2) + Math.min(3, Math.log1p(o.usage));
}
