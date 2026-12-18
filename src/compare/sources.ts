// The versions a comparison reads: the model on screen, a recorded revision of the part, or a
// file (part / assembly / STEP / IGES / STL). Other versions are rebuilt in their own kernel
// engines (keys "cmp:*", dropped afterwards) so the open document is never touched.
import type { App } from "../app";
import type { AssemblyDocument } from "../assembly/types";
import { evaluateParams } from "../core/params";
import { prepareDocument, resolveDocument } from "../core/resolve";
import type { Revision } from "../core/revisions";
import type { PartDocument } from "../core/types";
import { validatePart } from "../core/validate";
import type { BodyMesh, RFeature } from "../kernel/protocol";
import type { PlacedBody } from "./mesh";
import { hashText, type StructItem } from "./structure";

/** A component of a version (a part is one component without matrix). */
export interface CompareItem {
  id: string;
  name: string;
  bodies: PlacedBody[];
}

export interface CompareModel {
  label: string;
  items: CompareItem[];
  /** Assembly structure (assemblies only). */
  structure?: StructItem[];
}

const solids = (bodies: BodyMesh[]) => bodies.filter((b) => !b.surface && b.indices.length);

/** Hash of an assembly part definition (geometry only). */
export function partHash(p: AssemblyDocument["parts"][number]): string {
  return hashText(p.kind === "step" ? (p.step ?? "") : JSON.stringify([p.doc?.features, p.doc?.params, p.doc?.endOfPart]));
}

/** Structure (components with placements) of an assembly document. */
export function assemblyStructure(doc: AssemblyDocument): StructItem[] {
  const parts = new Map(doc.parts.map((p) => [p.id, p]));
  return doc.components.map((c) => {
    const p = parts.get(c.partId);
    return { id: c.id, name: c.name, partName: p?.name ?? "?", matrix: [...c.matrix], partHash: p ? partHash(p) : "" };
  });
}

/** The model shown now (part bodies, or the assembly components). */
export function currentModel(app: App, label = "現在のモデル"): CompareModel {
  if (app.env === "assembly") {
    const doc = app.asm.doc;
    const items = doc.components
      .filter((c) => c.visible !== false)
      .map((c) => ({ id: c.id, name: c.name, bodies: solids(app.asm.parts.get(c.partId)?.bodies ?? []).map((mesh) => ({ mesh, matrix: c.matrix })) }));
    return { label, items, structure: assemblyStructure(doc) };
  }
  return { label, items: [{ id: "part", name: app.store.doc.name, bodies: solids(app.bodies).map((mesh) => ({ mesh })) }] };
}

let seq = 0;

/** Rebuilds a feature list in a temporary engine. */
async function rebuildTemp(app: App, features: RFeature[]): Promise<BodyMesh[]> {
  const key = `cmp:${++seq}`;
  try {
    const res = await app.kernel.rebuildKey(key, features);
    const errs = Object.values(res.errors);
    if (!res.bodies.length && errs.length) throw new Error(errs[0]);
    return solids(res.bodies);
  } finally {
    void app.kernel.dropEngine(key).catch(() => {});
  }
}

/** Kernel features of a part document (a copy is resolved). */
export function partFeatures(doc: PartDocument): RFeature[] {
  const d = JSON.parse(JSON.stringify(doc)) as PartDocument;
  const values = evaluateParams(d.params);
  prepareDocument(d, values);
  return resolveDocument(d, values).features;
}

export async function partModel(app: App, doc: PartDocument, label: string): Promise<CompareModel> {
  const bodies = await rebuildTemp(app, partFeatures(doc));
  return { label, items: [{ id: "part", name: doc.name, bodies: bodies.map((mesh) => ({ mesh })) }] };
}

/** A recorded revision of the open part. */
export function revisionModel(app: App, rev: Revision): Promise<CompareModel> {
  const doc = { ...JSON.parse(JSON.stringify(app.store.doc)), ...JSON.parse(JSON.stringify(rev.snapshot)) } as PartDocument;
  return partModel(app, doc, `版 ${rev.rev}`);
}

export async function assemblyModel(app: App, doc: AssemblyDocument, label: string): Promise<CompareModel> {
  const built = new Map<string, BodyMesh[]>();
  for (const p of doc.parts) {
    const features: RFeature[] = p.kind === "step" ? [{ id: "import", type: "import", format: "step", data: p.step ?? "" }] : p.doc ? partFeatures(p.doc) : [];
    try {
      built.set(p.id, features.length ? await rebuildTemp(app, features) : []);
    } catch {
      built.set(p.id, []);
    }
  }
  const items = doc.components.filter((c) => c.visible !== false).map((c) => ({ id: c.id, name: c.name, bodies: (built.get(c.partId) ?? []).map((mesh) => ({ mesh, matrix: c.matrix })) }));
  return { label, items, structure: assemblyStructure(doc) };
}

function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** File formats a comparison can read. */
export const COMPARE_EXTS = ".3dcp,.3dca,.json,.step,.stp,.igs,.iges,.stl";

/** A version read from a file. */
export async function fileModel(app: App, f: File): Promise<CompareModel> {
  const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
  const label = f.name;
  if (ext === "3dca" || ext === "3dcp" || ext === "json") {
    const raw = JSON.parse(await f.text()) as { format?: string };
    if (raw.format === "3dcad-assembly") return assemblyModel(app, raw as AssemblyDocument, label);
    return partModel(app, validatePart(raw).doc, label);
  }
  let feature: RFeature;
  if (ext === "step" || ext === "stp") feature = { id: "import", type: "import", format: "step", data: await f.text() };
  else if (ext === "igs" || ext === "iges") feature = { id: "import", type: "import", format: "iges", data: await f.text() };
  else if (ext === "stl") feature = { id: "import", type: "import", format: "stl", data: base64(new Uint8Array(await f.arrayBuffer())) };
  else throw new Error(`比較できないファイル形式です: .${ext}`);
  const bodies = await rebuildTemp(app, [feature]);
  return { label, items: [{ id: "part", name: f.name, bodies: bodies.map((mesh) => ({ mesh })) }] };
}

