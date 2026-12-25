// Motor drive curves (機構シミュレーション): the drive value q(t) and its
// first two time derivatives for a sweep a → b over T seconds. Pure, unit
// tested; used by the assembly drive panel and the textbook simulator.

export type DriveKind = "constant" | "ramp" | "sine" | "cubic" | "trapezoid" | "cycloid" | "table";

export interface DriveCurve {
  kind: DriveKind;
  /** trapezoid: acceleration share of T (0 < f ≤ 0.5) */
  accFrac?: number;
  /** sine: oscillation a ± (b − a) / 2 around the middle, `cycles` periods in T */
  cycles?: number;
  /** table: (t s, q) pairs, sorted by t; linear interpolation, held outside */
  table?: [number, number][];
}

export interface DriveState {
  q: number;
  /** dq/dt */
  v: number;
  /** d²q/dt² */
  a: number;
}

export const DRIVE_LABELS: Record<DriveKind, string> = {
  constant: "等速",
  ramp: "ランプ (等加速)",
  sine: "正弦波 (往復)",
  cubic: "3 次曲線 (ゆっくり始まり止まる)",
  trapezoid: "台形 (加速-定速-減速)",
  cycloid: "サイクロイド",
  table: "表 (時刻, 値)",
};

/** Normalised motion law u(s), u'(s), u''(s) for s ∈ [0, 1]. */
function law(kind: DriveKind, s: number, f: number): [number, number, number] {
  switch (kind) {
    case "ramp":
      return [s * s, 2 * s, 2];
    case "cubic":
      return [3 * s * s - 2 * s ** 3, 6 * s - 6 * s * s, 6 - 12 * s];
    case "cycloid":
      return [s - Math.sin(2 * Math.PI * s) / (2 * Math.PI), 1 - Math.cos(2 * Math.PI * s), 2 * Math.PI * Math.sin(2 * Math.PI * s)];
    case "trapezoid": {
      const v = 1 / (1 - f);
      if (s < f) return [(0.5 * v * s * s) / f, (v * s) / f, v / f];
      if (s <= 1 - f) return [0.5 * v * f + v * (s - f), v, 0];
      const r = 1 - s;
      return [1 - (0.5 * v * r * r) / f, (v * r) / f, -v / f];
    }
    default:
      return [s, 1, 0];
  }
}

export function driveAt(c: DriveCurve, a: number, b: number, T: number, t: number): DriveState {
  const d = b - a;
  if (c.kind === "table") {
    const p = c.table ?? [];
    if (!p.length) return { q: a, v: 0, a: 0 };
    if (t <= p[0][0]) return { q: p[0][1], v: 0, a: 0 };
    for (let i = 1; i < p.length; i++)
      if (t <= p[i][0]) {
        const dt = p[i][0] - p[i - 1][0] || 1e-12;
        const v = (p[i][1] - p[i - 1][1]) / dt;
        return { q: p[i - 1][1] + v * (t - p[i - 1][0]), v, a: 0 };
      }
    return { q: p[p.length - 1][1], v: 0, a: 0 };
  }
  if (c.kind === "sine") {
    const n = c.cycles ?? 1, w = (2 * Math.PI * n) / T, A = d / 2;
    return { q: a + A - A * Math.cos(w * t), v: A * w * Math.sin(w * t), a: A * w * w * Math.cos(w * t) };
  }
  const s = Math.max(0, Math.min(1, t / T));
  const f = Math.max(1e-6, Math.min(0.5, c.accFrac ?? 0.25));
  const [u, du, ddu] = law(c.kind, s, f);
  const inside = t >= 0 && t <= T;
  return { q: a + d * u, v: inside ? (d * du) / T : 0, a: inside ? (d * ddu) / (T * T) : 0 };
}

/** Parse "t, q" lines (or ";" separated pairs) into a sorted table. */
export function parseTable(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const line of text.split(/[\n;]+/)) {
    const m = line.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (m.length >= 2 && isFinite(m[0]) && isFinite(m[1])) out.push([m[0], m[1]]);
  }
  return out.sort((x, y) => x[0] - y[0]);
}
