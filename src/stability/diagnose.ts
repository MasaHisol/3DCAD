// Rebuild-error diagnosis (形状の安定化): for every failed feature, which
// reference broke and why, and the repair candidates — pick one of the
// proposed faces / edges, reselect by hand, edit the sketch / feature, or
// suppress. Choices of a replacement name are remembered (`doc.refMemory`)
// and re-applied automatically when the same name breaks again.

import { displayName, edgeFaces, nameFeature, type BrokenRef } from "../core/naming";
import type { Feature, PartDocument } from "../core/types";

export type RepairKind = "candidate" | "reselect" | "editSketch" | "editFeature" | "suppress";

export interface RepairOption {
  kind: RepairKind;
  label: string;
  /** Broken reference index in the feature's list (candidate / reselect). */
  ref?: number;
  /** Candidate index in the broken reference (candidate). */
  candidate?: number;
  /** Feature to open (editSketch / editFeature). */
  target?: string;
}

export interface Diagnosis {
  featureId: string;
  featureName: string;
  /** Which reference (e.g. "エッジ 1 (E[…])"), absent for plain errors. */
  reference?: string;
  /** Why it failed, in plain words. */
  cause: string;
  options: RepairOption[];
}

const featureLabel = (doc: PartDocument, id: string) => doc.features.find((f) => f.id === id)?.name ?? id;

/** Upstream features named in a topology name (the features that produced its faces). */
export function originFeatures(doc: PartDocument, name: string | undefined): string[] {
  if (!name) return [];
  const faces = name.startsWith("E[") ? edgeFaces(name) : [name];
  const ids = new Set(faces.map(nameFeature));
  return doc.features.filter((f) => ids.has(f.id)).map((f) => f.id);
}

function sketchOf(doc: PartDocument, f: Feature | undefined): string | undefined {
  const s = (f as (Feature & { sketch?: string }) | undefined)?.sketch;
  return s && doc.features.some((x) => x.id === s) ? s : undefined;
}

export function diagnose(doc: PartDocument, errors: Record<string, string>, broken: Record<string, BrokenRef[]>): Diagnosis[] {
  const out: Diagnosis[] = [];
  const ids = new Set([...Object.keys(broken), ...Object.keys(errors)]);
  for (const id of doc.features.map((f) => f.id).filter((x) => ids.has(x))) {
    const f = doc.features.find((x) => x.id === id);
    const name = f?.name ?? id;
    const list = broken[id] ?? [];
    list.forEach((br, k) => {
      const label = br.kind === "edge" ? "エッジ" : "面";
      const origins = originFeatures(doc, br.name);
      const up = origins.filter((o) => o !== id).map((o) => `「${featureLabel(doc, o)}」`);
      const why = br.reason === "ambiguous" ? `同じ条件の${label}が複数あり、どれか決められません` : `参照していた${label}が見つかりません`;
      const cause = `${why}${up.length ? `。上流の ${up.join("・")} の編集で形状が変わった可能性があります` : ""}`;
      const options: RepairOption[] = br.candidates.slice(0, 3).map((c, ci) => ({ kind: "candidate", label: `候補 ${ci + 1}: ${displayName(c.name)}`, ref: k, candidate: ci }));
      options.push({ kind: "reselect", label: `${label}を選び直す`, ref: k });
      for (const o of origins) {
        const sk = sketchOf(doc, doc.features.find((x) => x.id === o));
        if (sk && o !== id) options.push({ kind: "editSketch", label: `「${featureLabel(doc, sk)}」を編集`, target: sk });
      }
      options.push({ kind: "suppress", label: `「${name}」を抑制` });
      out.push({ featureId: id, featureName: name, reference: `${label} ${br.slot + 1} (${displayName(br.name)})`, cause, options });
    });
    if (!list.length && errors[id]) {
      const options: RepairOption[] = [{ kind: "editFeature", label: `「${name}」を編集`, target: id }];
      const sk = sketchOf(doc, f);
      if (sk) options.push({ kind: "editSketch", label: `「${featureLabel(doc, sk)}」を編集`, target: sk });
      options.push({ kind: "suppress", label: `「${name}」を抑制` });
      out.push({ featureId: id, featureName: name, cause: errors[id], options });
    }
  }
  return out;
}

/** Remember that the broken name `from` was replaced by `to`. */
export function rememberChoice(doc: PartDocument, from: string | undefined, to: string | undefined) {
  if (!from || !to || from === to) return;
  doc.refMemory = { ...(doc.refMemory ?? {}), [from]: to };
}

/** Candidate index matching a remembered replacement, or -1. */
export function rememberedCandidate(doc: PartDocument, br: BrokenRef): number {
  const want = br.name ? doc.refMemory?.[br.name] : undefined;
  if (!want) return -1;
  const hits = br.candidates.map((c, i) => (c.name === want ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}
