// 写真調レンダリングの材質・環境のプリセット. Environments are generated procedurally (no
// bundled HDR images: small and free of image licences).
import * as THREE from "three";
import { ProceduralEquirectTexture } from "three-gpu-pathtracer";

export type MaterialPreset = "metal-brushed" | "metal-polished" | "plastic-glossy" | "plastic-matte" | "rubber" | "glass";

export const MATERIAL_PRESETS: Record<MaterialPreset, string> = {
  "metal-brushed": "金属 (ヘアライン)",
  "metal-polished": "金属 (鏡面)",
  "plastic-glossy": "樹脂 (光沢)",
  "plastic-matte": "樹脂 (つや消し)",
  rubber: "ゴム",
  glass: "ガラス",
};

/** Preset of a part material name (材料と色). */
export function presetOfMaterial(name: string | undefined, color?: string): MaterialPreset {
  const n = name ?? "";
  if (/黄銅|銅|クロム|鏡/.test(n)) return "metal-polished";
  if (/鋼|アルミ|チタン|金属/.test(n)) return "metal-brushed";
  if (/ゴム|エラストマ/.test(n)) return "rubber";
  if (/ガラス|透明|アクリル/.test(n)) return "glass";
  if (/ナイロン|木/.test(n)) return "plastic-matte";
  if (/ABS|ポリ|樹脂|PC|PP/.test(n)) return "plastic-glossy";
  // unknown (imported / assembly bodies): greys look like metal, colours like plastic
  if (color) {
    const c = new THREE.Color(color);
    const hsl = { h: 0, s: 0, l: 0 };
    c.getHSL(hsl);
    return hsl.s < 0.12 && hsl.l > 0.45 ? "metal-brushed" : "plastic-glossy";
  }
  return "plastic-glossy";
}

/** A physical material of a preset and colour. */
export function makeMaterial(p: MaterialPreset, color: THREE.ColorRepresentation): THREE.MeshPhysicalMaterial {
  const m = new THREE.MeshPhysicalMaterial({ color });
  switch (p) {
    case "metal-brushed":
      Object.assign(m, { metalness: 1, roughness: 0.32 });
      break;
    case "metal-polished":
      Object.assign(m, { metalness: 1, roughness: 0.06 });
      break;
    case "plastic-glossy":
      Object.assign(m, { metalness: 0, roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.1 });
      break;
    case "plastic-matte":
      Object.assign(m, { metalness: 0, roughness: 0.7 });
      break;
    case "rubber":
      Object.assign(m, { metalness: 0, roughness: 0.92 });
      break;
    case "glass":
      Object.assign(m, { metalness: 0, roughness: 0.02, transmission: 1, ior: 1.5, thickness: 2 });
      break;
  }
  return m;
}

export type EnvPreset = "studio" | "outdoor" | "softbox";

export const ENV_PRESETS: Record<EnvPreset, string> = { studio: "スタジオ", outdoor: "屋外 (晴天)", softbox: "ソフトボックス" };

/** Background colour shown behind the model per environment. */
export const ENV_BACKGROUND: Record<EnvPreset, string> = { studio: "#e9ebee", outdoor: "#bcd3ea", softbox: "#2a2d33" };

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** An environment map generated for a preset (Y up). */
export function makeEnvironment(p: EnvPreset, size = 256): ProceduralEquirectTexture {
  const tex = new ProceduralEquirectTexture(size * 2, size);
  const dir = new THREE.Vector3();
  // light sources: direction, angular radius (cos), intensity, colour
  const lights: { d: THREE.Vector3; cos: number; i: number; c: THREE.Color }[] = [];
  let top = new THREE.Color(1, 1, 1), bottom = new THREE.Color(0.2, 0.2, 0.22), base = 0.8;
  if (p === "studio") {
    top = new THREE.Color(0.95, 0.96, 1);
    bottom = new THREE.Color(0.32, 0.32, 0.34);
    lights.push({ d: new THREE.Vector3(0.6, 0.8, 0.5).normalize(), cos: Math.cos(0.35), i: 6, c: new THREE.Color(1, 0.98, 0.95) });
    lights.push({ d: new THREE.Vector3(-0.7, 0.5, -0.3).normalize(), cos: Math.cos(0.45), i: 2.5, c: new THREE.Color(0.9, 0.95, 1) });
  } else if (p === "outdoor") {
    top = new THREE.Color(0.35, 0.55, 0.95);
    bottom = new THREE.Color(0.35, 0.32, 0.28);
    base = 1;
    lights.push({ d: new THREE.Vector3(0.4, 0.75, 0.3).normalize(), cos: Math.cos(0.04), i: 400, c: new THREE.Color(1, 0.95, 0.85) });
  } else {
    top = new THREE.Color(0.08, 0.08, 0.09);
    bottom = new THREE.Color(0.03, 0.03, 0.035);
    base = 1;
    lights.push({ d: new THREE.Vector3(0, 1, 0.15).normalize(), cos: Math.cos(0.5), i: 8, c: new THREE.Color(1, 1, 1) });
    lights.push({ d: new THREE.Vector3(1, 0.3, 0.6).normalize(), cos: Math.cos(0.3), i: 4, c: new THREE.Color(1, 1, 1) });
  }
  tex.generationCallback = (polar, _uv, _coord, color) => {
    dir.setFromSpherical(polar);
    const t = smooth(-0.15, 0.6, dir.y);
    color.lerpColors(bottom, top, t).multiplyScalar(base);
    for (const l of lights) {
      const k = smooth(l.cos, l.cos + (1 - l.cos) * 0.25, dir.dot(l.d));
      if (k > 0) color.add(l.c.clone().multiplyScalar(l.i * k));
    }
  };
  tex.update();
  return tex;
}
