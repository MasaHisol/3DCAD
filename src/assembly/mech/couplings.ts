// Coupled constraints (機構シミュレーション): gears (incl. internal gears and
// rack & pinion), lead screws and cam-followers relate a driven constraint
// value to the driver's. Values: angles in degrees, offsets in mm. Pure.

export type CouplingKind = "gear" | "rack" | "screw" | "cam";
export type CamLaw = "cycloid" | "harmonic" | "poly345";

export interface Coupling {
  kind: CouplingKind;
  /** driven constraint id (assembly) */
  target: string;
  /** gear: driver / driven tooth counts; internal: same rotation sense */
  z1?: number;
  z2?: number;
  internal?: boolean;
  /** rack: pinion pitch radius mm (= module · z / 2) */
  radius?: number;
  /** screw: lead mm per revolution (multi-start: pitch × starts); left-hand = negative */
  lead?: number;
  /** cam: lift mm, rise / dwell / return angles deg (rest of 360° is the low dwell) */
  lift?: number;
  rise?: number;
  dwell?: number;
  ret?: number;
  law?: CamLaw;
}

export const COUPLING_LABELS: Record<CouplingKind, string> = { gear: "歯車 (回転 → 回転)", rack: "ラック & ピニオン (回転 → 直線)", screw: "ねじ (回転 → 直線、リード)", cam: "カム・フォロワ (回転 → 直線)" };

/** Speed ratio driven / driver (rotation: −z1/z2 for external gears). */
export function gearRatio(z1: number, z2: number, internal = false): number {
  return ((internal ? 1 : -1) * z1) / z2;
}

/** Normalised rise law y(s), s ∈ [0, 1] → [0, 1]. */
export function riseLaw(law: CamLaw, s: number): number {
  const x = Math.max(0, Math.min(1, s));
  if (law === "harmonic") return (1 - Math.cos(Math.PI * x)) / 2;
  if (law === "poly345") return 10 * x ** 3 - 15 * x ** 4 + 6 * x ** 5;
  return x - Math.sin(2 * Math.PI * x) / (2 * Math.PI);
}

/** Follower lift (mm) at cam angle θ (deg). */
export function camLift(c: Pick<Coupling, "lift" | "rise" | "dwell" | "ret" | "law">, thetaDeg: number): number {
  const h = c.lift ?? 10, b1 = c.rise ?? 120, b2 = c.dwell ?? 60, b3 = c.ret ?? 120, law = c.law ?? "cycloid";
  const th = ((thetaDeg % 360) + 360) % 360;
  if (th < b1) return h * riseLaw(law, th / b1);
  if (th < b1 + b2) return h;
  if (th < b1 + b2 + b3) return h * (1 - riseLaw(law, (th - b1 - b2) / b3));
  return 0;
}

/**
 * Change of the driven value for a driver change `dIn` (deg when the driver
 * is an angle, mm otherwise). `in0` is the driver value at the start (cam).
 */
export function coupledDelta(c: Coupling, dIn: number, in0 = 0): number {
  switch (c.kind) {
    case "gear":
      return gearRatio(c.z1 ?? 20, c.z2 ?? 40, c.internal) * dIn;
    case "rack":
      return ((c.radius ?? 10) * dIn * Math.PI) / 180;
    case "screw":
      return ((c.lead ?? 1) * dIn) / 360;
    case "cam":
      return camLift(c, in0 + dIn) - camLift(c, in0);
  }
}
