import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { driveAt, parseTable, type DriveKind } from "../src/assembly/mech/drive";
import { camLift, coupledDelta, gearRatio } from "../src/assembly/mech/couplings";
import { fourBarAngles, gearTrain, pendulumTorque, sliderCrank, sliderCrankForces, sliderCrankMotion, solvePlanar, type PlanarCon } from "../src/assembly/mech/planar";
import { jointReactions, jointTree } from "../src/assembly/mech/reactions";
import { kinematics } from "../src/assembly/kinematics";
import { solveDynamics, type Frame } from "../src/assembly/dynamics";
import { plotSvg } from "../src/assembly/mech/plot";

const rel = (a: number, b: number) => Math.abs(a - b) / Math.max(1e-9, Math.abs(b));

describe("drive curves", () => {
  it("start / end values and consistent derivatives", () => {
    for (const kind of ["constant", "ramp", "cubic", "trapezoid", "cycloid"] as DriveKind[]) {
      const c = { kind, accFrac: 0.3 };
      expect(driveAt(c, 10, 70, 2, 0).q).toBeCloseTo(10, 9);
      expect(driveAt(c, 10, 70, 2, 2).q).toBeCloseTo(70, 9);
      for (const t of [0.3, 0.9, 1.5]) {
        const h = 1e-5, s = driveAt(c, 10, 70, 2, t);
        expect(s.v).toBeCloseTo((driveAt(c, 10, 70, 2, t + h).q - driveAt(c, 10, 70, 2, t - h).q) / (2 * h), 4);
        expect(s.a).toBeCloseTo((driveAt(c, 10, 70, 2, t + h).v - driveAt(c, 10, 70, 2, t - h).v) / (2 * h), 2);
      }
    }
    const s = { kind: "sine" as const, cycles: 2 };
    expect(driveAt(s, 0, 40, 1, 0.25).q).toBeCloseTo(40, 9);
    expect(driveAt(s, 0, 40, 1, 0.5).q).toBeCloseTo(0, 9);
    const tab = { kind: "table" as const, table: parseTable("0, 0\n1, 90\n2 30") };
    expect(driveAt(tab, 0, 0, 2, 0.5).q).toBeCloseTo(45);
    expect(driveAt(tab, 0, 0, 2, 1.5).v).toBeCloseTo(-60);
  });
});

describe("gear / screw / cam couplings", () => {
  it("gear ratio sets the driven speed", () => {
    expect(gearRatio(20, 60)).toBeCloseTo(-1 / 3);
    expect(gearRatio(20, 80, true)).toBeCloseTo(0.25);
    // driver at 300 rpm sampled in time: driven speed by finite differences = −z1/z2 · ω
    const w = 300 * 6; // deg/s
    const t = Array.from({ length: 101 }, (_, i) => i / 1000);
    const out = t.map((ti) => coupledDelta({ kind: "gear", target: "x", z1: 18, z2: 54 }, w * ti));
    const v = (out[60] - out[40]) / (t[60] - t[40]);
    expect(rel(v, (-w * 18) / 54)).toBeLessThan(1e-9);
    expect(gearTrain(1500, [[20, 60], [15, 45]])).toBeCloseTo(1500 / 9);
  });
  it("rack & pinion and screw lead", () => {
    expect(coupledDelta({ kind: "rack", target: "x", radius: 20 }, 360)).toBeCloseTo(2 * Math.PI * 20, 9);
    expect(coupledDelta({ kind: "screw", target: "x", lead: 5 }, 360 * 3)).toBeCloseTo(15, 12);
    expect(coupledDelta({ kind: "screw", target: "x", lead: -2 }, 180)).toBeCloseTo(-1, 12);
  });
  it("cam lift follows rise / dwell / return", () => {
    const c = { lift: 12, rise: 90, dwell: 90, ret: 90, law: "poly345" as const };
    expect(camLift(c, 0)).toBeCloseTo(0);
    expect(camLift(c, 45)).toBeCloseTo(6);
    expect(camLift(c, 135)).toBeCloseTo(12);
    expect(camLift(c, 225)).toBeCloseTo(6);
    expect(camLift(c, 300)).toBeCloseTo(0);
    expect(camLift({ ...c, law: "cycloid" }, 90 + 360)).toBeCloseTo(12);
  });
});

/** Slider-crank with the planar solver: points 0 = crank pivot, 1 = crank pin, 2 = slider. */
function solveSliderCrank(r: number, l: number, thetas: number[]) {
  let x = [0, 0, r, 0, r + l, 0];
  return thetas.map((th) => {
    const cons: PlanarCon[] = [{ kind: "fix", i: 0, x: 0, y: 0 }, { kind: "crank", i: 1, cx: 0, cy: 0, r, theta: th }, { kind: "dist", i: 1, j: 2, len: l }, { kind: "liney", i: 2, c: 0 }];
    const s = solvePlanar(x, cons);
    expect(s.ok).toBe(true);
    x = s.x;
    return x[4];
  });
}

describe("slider-crank vs closed form", () => {
  const r = 30, l = 100, w = 2 * Math.PI * 2; // 2 rev/s
  const t = Array.from({ length: 401 }, (_, i) => i * 0.00125);
  const xs = solveSliderCrank(r, l, t.map((ti) => w * ti));
  it("position", () => {
    t.forEach((ti, i) => expect(Math.abs(xs[i] - sliderCrank(r, l, w * ti).x)).toBeLessThan(1e-6));
  });
  it("velocity and acceleration (finite differences of the solved poses)", () => {
    const k = kinematics(t.map((ti, i) => ({ t: ti, p: [xs[i], 0, 0] })));
    const vmax = Math.max(...t.map((ti) => Math.abs(sliderCrankMotion(r, l, w * ti, w).v)));
    for (let i = 5; i < t.length - 5; i += 7) {
      const m = sliderCrankMotion(r, l, w * t[i], w);
      expect(Math.abs(k.vel[i] - Math.abs(m.v)) / vmax).toBeLessThan(2e-3);
    }
    expect(Math.abs(vmax - r * w * Math.sqrt(1 + (r / l) ** 2))).toBeLessThan(0.05 * r * w);
  });
  it("four-bar: solver agrees with the closed form", () => {
    const [a, b, c, d] = [20, 60, 50, 70];
    let x = [0, 0, a, 0, d + 10, 45, d, 0];
    for (const th of [0.3, 1, 2, 3, 4.5]) {
      const cons: PlanarCon[] = [{ kind: "fix", i: 0, x: 0, y: 0 }, { kind: "fix", i: 3, x: d, y: 0 }, { kind: "crank", i: 1, cx: 0, cy: 0, r: a, theta: th }, { kind: "dist", i: 1, j: 2, len: b }, { kind: "dist", i: 2, j: 3, len: c }];
      x = solvePlanar(x, cons).x;
      const cf = fourBarAngles(a, b, c, d, th)!;
      expect(Math.atan2(x[5], x[4] - d)).toBeCloseTo(cf.psi, 5);
    }
  });
});

describe("motor torque vs analytic (inverse dynamics on recorded poses)", () => {
  it("pendulum", () => {
    const m = 2, L = 250, n = 400, T = 2;
    const frames: Frame[] = [];
    const drv = { kind: "cubic" as const };
    for (let i = 0; i <= n; i++) {
      const t = (T * i) / n, q = driveAt(drv, 0, Math.PI / 2, T, t).q;
      frames.push({ t, q, mats: new Map([["rod", new THREE.Matrix4().makeRotationY(q).toArray()]]) });
    }
    const res = solveDynamics({ frames, bodies: [{ id: "rod", mass: m, com: [0, 0, -L], inertia: [0, 0, 0, 0, 0, 0, 0, 0, 0] }], gravity: [0, 0, -9.81], loads: [], springs: [], angular: true });
    const peak = Math.max(...res.effort.map(Math.abs));
    for (let i = 10; i < n - 10; i += 13) {
      const s = driveAt(drv, 0, Math.PI / 2, T, frames[i].t);
      const ref = pendulumTorque(m, L, s.q, s.a) / 1000;
      expect(Math.abs(res.effort[i] - ref) / peak).toBeLessThan(0.01);
    }
    // static joint reaction ≈ m·g when slow, tree from the ground
    const tree = jointTree([{ id: "g", grounded: true }, { id: "rod", grounded: false }], [{ id: "pin", a: "g", b: "rod" }]);
    const R = jointReactions(frames, [{ id: "rod", mass: m, com: [0, 0, -L], inertia: [] }], [0, 0, -9.81], [], tree).get("pin")!;
    expect(R[1]).toBeCloseTo(m * 9.81, 1);
  });
  it("slider-crank crank torque", () => {
    const r = 40, l = 120, m = 1.5, F = 30, w = 2 * Math.PI, n = 720;
    const frames: Frame[] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, th = w * t;
      frames.push({ t, q: th, mats: new Map([["slider", new THREE.Matrix4().makeTranslation(sliderCrank(r, l, th).x, 0, 0).toArray()]]) });
    }
    const res = solveDynamics({ frames, bodies: [{ id: "slider", mass: m, com: [0, 0, 0], inertia: [0, 0, 0, 0, 0, 0, 0, 0, 0] }], gravity: [0, 0, 0], loads: [{ kind: "force", comp: "slider", point: [0, 0, 0], vec: [-F, 0, 0] }], springs: [], angular: true });
    const ref = frames.map((f) => sliderCrankForces(r, l, f.q, w, 0, m, F).torque / 1000);
    const peak = Math.max(...ref.map(Math.abs));
    for (let i = 5; i < n - 5; i += 11) expect(Math.abs(res.effort[i] - ref[i]) / peak).toBeLessThan(0.01);
  });
});

describe("plot", () => {
  it("renders an SVG with every series", () => {
    const s = plotSvg("速度", [0, 1, 2], [{ name: "a", data: [0, 1, 4] }, { name: "b", data: [1, 2, 3] }], { yLabel: "mm/s" });
    expect(s.match(/class="pl-line"/g)!.length).toBe(2);
    expect(s).toContain("mm/s");
  });
});
