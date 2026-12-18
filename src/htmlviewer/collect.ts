// HTML viewer export (app side): gathers the shown model as display meshes (shared meshes +
// placements), the viewed items (bodies / components with names and tree paths), saved views,
// PMI and measure-note graphics captured from their 3D layers, markup and drawing sheets.
import type { Object3D, Line, Material, Vector3 } from "three";
import { Vector3 as V3 } from "three";
import type { App } from "../app";
import type { Vec3 } from "../core/types";
import { encodeMeshes } from "../io/meshCodec";
import type { BodyMesh } from "../kernel/protocol";
import type { HvAnnoLayer, HvBody, HvCamera, HvDoc, HvItem, HvView } from "./payload";
import { HV_VERSION } from "./payload";

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const hex = (m: Material | Material[] | undefined): string => {
  const mm = (Array.isArray(m) ? m[0] : m) as (Material & { color?: { getHexString(): string } }) | undefined;
  return mm?.color ? `#${mm.color.getHexString()}` : "#9aa5b1";
};

/** Lines and HTML labels (CSS2DObject) of a 3D layer, in world coordinates. */
export function captureLayer(root: Object3D | undefined): HvAnnoLayer {
  const out: HvAnnoLayer = { lines: [], labels: [] };
  if (!root) return out;
  root.updateMatrixWorld(true);
  const v = new V3(), w = new V3();
  root.traverse((o) => {
    const css = o as Object3D & { isCSS2DObject?: boolean; element?: HTMLElement };
    if (css.isCSS2DObject && css.element) {
      const text = css.element.textContent?.trim();
      if (text) out.labels.push({ p: o.getWorldPosition(new V3()).toArray().map(r3) as Vec3, text, color: css.element.style.color || undefined });
      return;
    }
    const line = o as Line & { isLineSegments?: boolean; isLineLoop?: boolean; isLine?: boolean };
    if (!line.isLine) return;
    const pos = line.geometry.getAttribute("position");
    if (!pos) return;
    const at = (i: number, t: Vector3) => t.fromBufferAttribute(pos, i).applyMatrix4(line.matrixWorld);
    const pts: number[] = [];
    const seg = (a: number, b: number) => pts.push(...at(a, v).toArray().map(r3), ...at(b, w).toArray().map(r3));
    if (line.isLineSegments) for (let i = 0; i + 1 < pos.count; i += 2) seg(i, i + 1);
    else {
      for (let i = 0; i + 1 < pos.count; i++) seg(i, i + 1);
      if (line.isLineLoop && pos.count > 2) seg(pos.count - 1, 0);
    }
    if (pts.length) out.lines.push({ color: hex(line.material), pts });
  });
  return out;
}

const camOf = (c: { target: Vec3; quat: [number, number, number, number]; height: number }): HvCamera => ({ target: c.target, quat: c.quat, height: c.height });

export interface Collected {
  doc: HvDoc;
  bin: Uint8Array;
}

/** Everything the viewer can show, before the export options filter it (payload.ts filterDoc). */
export async function collectDocument(app: App, o: { title: string; author: string; notes: string; expires: string; drawings: boolean }): Promise<Collected> {
  const vp = app.vp;
  const asm = app.env === "assembly" || (app.env === "drawing" && app.drawing.source === "assembly");
  const meshes: BodyMesh[] = [];
  const meshIndex = new Map<BodyMesh, number>();
  const bodies: HvBody[] = vp.bodies.map((b) => {
    let mi = meshIndex.get(b.data);
    if (mi === undefined) {
      const d = b.data;
      mi = meshes.length;
      meshIndex.set(d, mi);
      meshes.push({ name: d.name, bbox: d.bbox, positions: d.positions, normals: d.normals, indices: d.indices, faceRanges: new Int32Array(0), faces: [], edgePositions: d.edgePositions, edgeRanges: d.edgeRanges, edges: [] });
    }
    return { name: b.data.name, mesh: mi, ...(b.matrix ? { matrix: b.matrix.toArray().map((x) => r3(x)) } : {}), color: hex(b.mesh.material) };
  });
  const items: HvItem[] = app.viewCtx.items().map((it) => ({ id: it.id, name: it.name, bodies: it.bodies.filter((i) => i < bodies.length), ...(it.path?.length ? { path: it.path } : {}) }));
  const v = vp.view;
  const home: HvCamera = { target: v.target.toArray() as Vec3, quat: v.quat.toArray() as [number, number, number, number], height: v.height };
  const saved = asm ? app.asm.viewing.views() : (app.store.doc.views ?? []);
  const views: HvView[] = saved.map((s) => ({ id: s.id, name: s.name, camera: camOf(s.camera), hidden: [...s.hidden], transparent: [...s.transparent], ...(s.colors ? { colors: { ...s.colors } } : {}), sections: s.sections.map((x) => ({ normal: x.normal, constant: x.constant })) }));
  let drawings: { name: string; svg: string }[] = [];
  if (o.drawings) {
    try {
      drawings = await app.drawing.sheetSvgs(asm ? "assembly" : "part");
    } catch {
      drawings = [];
    }
  }
  const doc: HvDoc = {
    v: HV_VERSION,
    title: o.title,
    author: o.author,
    notes: o.notes,
    created: new Date().toISOString(),
    ...(o.expires ? { expires: o.expires } : {}),
    kind: asm ? "assembly" : "part",
    allowMeasure: true,
    items,
    bodies,
    home,
    views,
    pmi: captureLayer(vp.scene.getObjectByName("pmi")),
    measureNotes: captureLayer(vp.scene.getObjectByName("measure-notes")),
    markup: JSON.parse(JSON.stringify(app.markup.items())),
    drawings,
  };
  return { doc, bin: encodeMeshes(meshes) };
}
