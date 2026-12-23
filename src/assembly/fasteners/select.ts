// Fastener selection for a hole chain: bolt / screw size and standard length from
// the grip (stack + washers + nut + protrusion, or thread engagement in a tapped
// hole), and the placements of bolt, washers and nut on the hole axis.
import { threadByName } from "../../core/threads";
import type { Vec3 } from "../../core/types";
import { libFamily, NUT, WASHER } from "../../library/standard";
import type { HoleChain } from "./holes";

export type BoltKind = "iso4017" | "iso4762";

export interface FastenerOptions {
  bolt: BoltKind;
  washer: boolean;
  nut: boolean;
  /** Engagement factor in tapped holes (× d): 1.0 steel, 1.25 cast iron, 2.0 aluminium. */
  engagement: number;
}
export const DEFAULT_FASTENER_OPTIONS: FastenerOptions = { bolt: "iso4017", washer: true, nut: true, engagement: 1.5 };

export interface FastenerItem {
  family: "iso4017" | "iso4762" | "iso7089" | "iso4032";
  size: string;
  length: number;
  /** Column-major 4x4 (part -> assembly): part +Y axis, origin at its bearing face. */
  matrix: number[];
}

export interface FastenerPlan {
  chain: HoleChain;
  size: string;
  length: number;
  /** Required length before rounding to a standard length. */
  required: number;
  items: FastenerItem[];
  warning?: string;
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => mul(a, 1 / (Math.hypot(...a) || 1));

/** Rigid frame with its Y axis along `y` and origin `o`. */
export function frameY(o: Vec3, y: Vec3): number[] {
  const Y = unit(y);
  const a: Vec3 = Math.abs(Y[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
  const Z = unit(cross(a, Y));
  const X = cross(Y, Z);
  return [...X, 0, ...Y, 0, ...Z, 0, ...o, 1];
}

/** Smallest standard length ≥ need (or the largest ≤ max for tapped holes). */
export function standardLength(lengths: number[], need: number, max = Infinity): { length: number; ok: boolean } {
  const up = lengths.find((l) => l >= need - 1e-6 && l <= max + 1e-6);
  if (up !== undefined) return { length: up, ok: true };
  const fit = lengths.filter((l) => l <= max + 1e-6);
  if (Number.isFinite(max) && fit.length) return { length: fit[fit.length - 1], ok: false };
  return { length: lengths[lengths.length - 1] ?? need, ok: false };
}

export function planFastener(chain: HoleChain, o: FastenerOptions = DEFAULT_FASTENER_OPTIONS): FastenerPlan | null {
  const d = chain.d;
  if (!d || !NUT[d] || !WASHER[d]) return null;
  const fam = libFamily(o.bolt)!;
  const item = fam.items.find((i) => i.size === `M${d}`);
  if (!item) return null;
  const P = threadByName(`M${d}`)?.pitch ?? d * 0.15;
  const wh = WASHER[d][2];
  const m = NUT[d][1];
  const useNut = o.nut && !chain.tapped;
  const headWasher = o.washer;
  const nutWasher = o.washer && useNut;
  const grip = chain.grip;
  let required: number, max = Infinity;
  if (chain.tapped) {
    // screw into the tapped part: engagement e·d, leave one pitch at the bottom of a blind thread
    required = grip + (headWasher ? wh : 0) + o.engagement * d;
    max = grip + (headWasher ? wh : 0) + chain.tapLength - (chain.tapLength > o.engagement * d + P ? P : 0);
  } else {
    // through bolt: stack + washers + nut + at least 2 pitches protruding (JIS B 1180 recommendation)
    required = grip + (headWasher ? wh : 0) + (nutWasher ? wh : 0) + (useNut ? m : 0) + 2 * P;
  }
  const { length, ok } = standardLength(item.lengths, required, max);
  let warning: string | undefined;
  if (!ok) warning = chain.tapped ? `ねじ込み長さが不足します (必要 ${required.toFixed(1)} mm, 最大 ${max.toFixed(1)} mm)` : `規格長さを超えます (必要 ${required.toFixed(1)} mm)`;
  else if (!chain.tapped && !useNut) warning = "ナットなし (貫通穴)";
  const at = (t: number) => add(chain.origin, mul(chain.dir, t));
  const back = mul(chain.dir, -1);
  const items: FastenerItem[] = [];
  // head side: washer under the head (+Y of washer/bolt points out of the hole)
  const headT = chain.t0 - (headWasher ? wh : 0);
  if (headWasher) items.push({ family: "iso7089", size: `M${d}`, length: 0, matrix: frameY(at(chain.t0), back) });
  // the bolt's shank runs along its -Y from y = 0 (bearing face of the head)
  items.push({ family: o.bolt, size: `M${d}`, length, matrix: frameY(at(headT), back) });
  if (useNut) {
    if (nutWasher) items.push({ family: "iso7089", size: `M${d}`, length: 0, matrix: frameY(at(chain.t1), chain.dir) });
    items.push({ family: "iso4032", size: `M${d}`, length: 0, matrix: frameY(at(chain.t1 + (nutWasher ? wh : 0)), chain.dir) });
  }
  return { chain, size: `M${d}`, length, required, items, warning };
}
