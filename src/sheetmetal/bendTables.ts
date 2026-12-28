// 段階 7 板金の自動処理: material bend tables. K factor by R/T ratio per material, measured
// 90° bend deductions (press brake shop tables) per thickness / radius, and the
// standard relations
//   BA  = θ(rad) · (R + K·T)                    bend allowance (neutral-axis arc)
//   OSSB = (R + T) · tan(θ/2)                   outside setback
//   BD  = 2 · OSSB − BA                         bend deduction
// A measured deduction (when the table has the thickness / radius) overrides the formula.

export interface BendMaterial {
  id: string;
  name: string;
  /** K factor by inner radius / thickness: first row with rt <= maxRT wins. */
  kTable: { maxRT: number; k: number }[];
  /** Smallest inner radius / thickness that bends without cracking (90°). */
  minRT: number;
  /** Measured 90° bend deductions (mm) for thickness / inner radius pairs. */
  bd90: { t: number; r: number; bd: number }[];
  /** Tensile strength (MPa) for the press force estimate. */
  tensile: number;
}

export const BEND_MATERIALS: BendMaterial[] = [
  {
    id: "spcc",
    name: "SPCC (冷間圧延鋼板)",
    kTable: [
      { maxRT: 1, k: 0.33 },
      { maxRT: 3, k: 0.4 },
      { maxRT: Infinity, k: 0.5 },
    ],
    minRT: 0.5,
    bd90: [
      { t: 1, r: 1, bd: 1.8 },
      { t: 1.6, r: 1.6, bd: 2.9 },
      { t: 2, r: 2, bd: 3.6 },
      { t: 3.2, r: 3.2, bd: 5.8 },
    ],
    tensile: 270,
  },
  {
    id: "sus304",
    name: "SUS304 (ステンレス)",
    kTable: [
      { maxRT: 1, k: 0.36 },
      { maxRT: 3, k: 0.42 },
      { maxRT: Infinity, k: 0.5 },
    ],
    minRT: 1,
    bd90: [
      { t: 1, r: 1, bd: 1.9 },
      { t: 1.5, r: 1.5, bd: 2.8 },
      { t: 2, r: 2, bd: 3.7 },
    ],
    tensile: 520,
  },
  {
    id: "a5052",
    name: "A5052 (アルミ)",
    kTable: [
      { maxRT: 1, k: 0.35 },
      { maxRT: 3, k: 0.42 },
      { maxRT: Infinity, k: 0.5 },
    ],
    minRT: 1,
    bd90: [
      { t: 1, r: 1, bd: 1.8 },
      { t: 2, r: 2, bd: 3.6 },
      { t: 3, r: 3, bd: 5.4 },
    ],
    tensile: 230,
  },
];

export function bendMaterial(id: string): BendMaterial {
  return BEND_MATERIALS.find((m) => m.id === id) ?? BEND_MATERIALS[0];
}

/** K factor from the material table for inner radius R and thickness T. */
export function kFactorFor(mat: BendMaterial, t: number, r: number): number {
  const rt = t > 0 ? r / t : 0;
  return (mat.kTable.find((row) => rt <= row.maxRT + 1e-12) ?? mat.kTable[mat.kTable.length - 1]).k;
}

const rad = (deg: number) => (Math.abs(deg) * Math.PI) / 180;

/** Bend allowance (neutral arc length) for a bend of `angle`° (deflection). */
export function allowance(angle: number, t: number, r: number, k: number): number {
  return rad(angle) * (r + k * t);
}

/** Outside setback (R + T)·tan(θ/2). */
export function outsideSetback(angle: number, t: number, r: number): number {
  return (r + t) * Math.tan(rad(angle) / 2);
}

/** Bend deduction 2·OSSB − BA. */
export function deduction(angle: number, t: number, r: number, k: number): number {
  return 2 * outsideSetback(angle, t, r) - allowance(angle, t, r, k);
}

export interface BendCalc {
  k: number;
  ba: number;
  bd: number;
  /** "table" when a measured 90° deduction was used. */
  source: "formula" | "table";
}

/**
 * Bend values for a material: the K factor from its table; for 90° bends a measured
 * deduction (thickness and radius within 0.01 mm) overrides the formula, and the
 * allowance is derived back from it (BA = 2·OSSB − BD).
 */
export function bendCalc(mat: BendMaterial, angle: number, t: number, r: number): BendCalc {
  const k = kFactorFor(mat, t, r);
  if (Math.abs(Math.abs(angle) - 90) < 1e-6) {
    const row = mat.bd90.find((x) => Math.abs(x.t - t) < 0.01 && Math.abs(x.r - r) < 0.01);
    if (row) return { k: (2 * outsideSetback(90, t, r) - row.bd) / rad(90) / t - r / t, ba: 2 * outsideSetback(90, t, r) - row.bd, bd: row.bd, source: "table" };
  }
  return { k, ba: allowance(angle, t, r, k), bd: deduction(angle, t, r, k), source: "formula" };
}

/** Press brake air-bending force (kN) per the usual rule F = 1.42 · σ · L · T² / V / 1000. */
export function pressForce(mat: BendMaterial, t: number, lengthMm: number, v: number): number {
  return (1.42 * mat.tensile * lengthMm * t * t) / v / 1000;
}

/** Standard die V opening for a thickness (≈ 8 T, rounded up to the common series). */
export function standardV(t: number): number {
  const series = [4, 6, 8, 10, 12, 16, 20, 25, 32, 40, 50, 63, 80];
  const want = 8 * t;
  return series.find((v) => v >= want - 1e-9) ?? Math.ceil(want);
}

/** Minimum flange length (flat, from the bend line) that still spans the die shoulder: 0.7·V (90°). */
export function minFlange(v: number): number {
  return 0.7 * v;
}
