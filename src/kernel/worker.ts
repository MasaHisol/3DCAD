/// <reference lib="webworker" />
// Geometry worker: owns the OpenCascade instance so modelling never blocks the UI.
import opencascade from "replicad-opencascadejs";
import wasmUrl from "replicad-opencascadejs/wasm?url";
import { setOC } from "replicad";
import { drawView, exportPlaced, GeometryEngine, interferences, placeShape } from "./geometry";
import { buildRoutes, routeInterference, routeShapes } from "./route";
import { exportIgesNative, exportStepTree, exportStepXcaf, importStepAssembly } from "./exchange";
import { extKernel, extKernelError, extKernelIfLoaded, setExtLoader } from "./ext";
import { hlrProject } from "./hlr";
import { cachedViews, geomId, ViewCache } from "./viewcache";

const viewCache = new ViewCache();
import { runMeasure } from "../measure/kernel";
import { interferenceEx } from "./interferenceK";
import { sectionShapes } from "./section";
import type { BodyMesh, ExtKernelInfo, Placement, ThreadInfo, WorkerRequest, WorkerResponse } from "./protocol";

// Extended kernel: the full opencascade.js build, fetched and compiled only when an
// operation needs it (IGES, XCAF STEP read, ShapeFix_Shape healing). Bundled locally.
setExtLoader(async () => {
  const [{ default: init }, { default: url }] = await Promise.all([import("occt-full/opencascade.full.js"), import("occt-full/opencascade.full.wasm?url")]);
  return init({ locateFile: (p: string) => (p.endsWith(".wasm") ? url : p) });
});
import type { Vec3 } from "../core/types";

/** Threads of a placed part, in assembly coordinates (column-major matrix). */
function placedThreads(ps: Placement[]): ThreadInfo[] {
  return ps.flatMap((p) => {
    const m = p.matrix;
    const pt = (v: Vec3, w: number): Vec3 => [0, 1, 2].map((i) => m[i] * v[0] + m[4 + i] * v[1] + m[8 + i] * v[2] + m[12 + i] * w) as Vec3;
    return engineFor(p.key).threads.map((t) => ({ ...t, origin: pt(t.origin, 1), dir: pt(t.dir, 0) }));
  });
}

// debug: compare every incremental rebuild with a full one (VITE_VERIFY_REBUILD=1)
GeometryEngine.verify = import.meta.env?.VITE_VERIFY_REBUILD === "1";

const engines = new Map<string, GeometryEngine>();
let ready: Promise<void> | null = null;

function engineFor(key = "main"): GeometryEngine {
  let e = engines.get(key);
  if (!e) {
    e = new GeometryEngine();
    engines.set(key, e);
  }
  return e;
}

function placed(ps: Placement[]) {
  const out: { shape: ReturnType<typeof placeShape>; name: string; index: number }[] = [];
  ps.forEach((p, index) => {
    for (const b of engineFor(p.key).bodies) out.push({ shape: placeShape(b, p.matrix), name: p.name, index });
  });
  return out;
}

function init(): Promise<void> {
  if (!ready) {
    ready = (async () => {
      const OC = await (opencascade as unknown as (o: object) => Promise<unknown>)({ locateFile: () => wasmUrl });
      setOC(OC as never);
    })();
  }
  return ready;
}

async function handle(req: WorkerRequest): Promise<{ result: unknown; transfer: Transferable[] }> {
  await init();
  const eng = engineFor("key" in req ? req.key : undefined);
  switch (req.kind) {
    case "init":
      return { result: true, transfer: [] };
    case "dropEngine":
      engines.get(req.key)?.dispose();
      engines.delete(req.key);
      return { result: true, transfer: [] };
    case "drawViews": {
      // cache by geometry identity + view parameters: only changed views are projected
      const src = req.placements
        ? req.placements.map((p) => `${engineFor(p.key).bodies.map(geomId).join(",")}@${p.matrix.join(",")}`).join(";")
        : eng.bodies.map(geomId).join(",");
      const threadsOf = () => (req.placements ? placedThreads(req.placements) : eng.threads);
      const source = `${src}|${JSON.stringify(threadsOf())}`;
      const result = cachedViews(viewCache, source, req.views, (todo) => {
        const items = req.placements
          ? placed(req.placements).map((x) => ({ shape: x.shape, tag: x.index }))
          : eng.bodies.map((shape, i) => ({ shape, tag: i }));
        const threads = threadsOf();
        return todo.map((v) => drawView(items, v, threads));
      });
      return { result, transfer: [] };
    }
    case "exportAssembly": {
      let blob: Blob;
      if (req.format === "step") {
        // assembly structure: one product per part (shared by its instances), placed components
        const keys = [...new Set(req.placements.map((p) => p.key))];
        const parts = keys.map((k) => {
          const p = req.placements.find((x) => x.key === k)!;
          return { name: p.part ?? p.name, color: p.color, shapes: engineFor(k).bodies };
        });
        const comps = req.placements.map((p) => ({ part: keys.indexOf(p.key), name: p.name, matrix: p.matrix }));
        const routes = req.withRoutes ? routeShapes() : [];
        if (routes.length) {
          parts.push({ name: "配管・配線", color: "#8a96a8", shapes: routes.map((r) => r.shape) });
          comps.push({ part: parts.length - 1, name: "配管・配線", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
        }
        if (req.tree) {
          // nested assembly: sub-assemblies become their own products (hierarchy kept)
          type N = import("../assembly/nested/nested").ExportNode;
          const conv = (n: N): import("./exchange").AsmNode => ({ name: n.name, product: n.product, matrix: n.matrix, part: n.comp !== undefined ? comps[n.comp]?.part : undefined, children: n.children.map(conv) });
          const tree = req.tree.map(conv);
          if (routes.length) tree.push({ name: "配管・配線", product: "配管・配線", matrix: comps[comps.length - 1].matrix, part: parts.length - 1, children: [] });
          blob = exportStepTree(parts, tree, req.name ?? "アセンブリ");
        } else blob = exportStepXcaf(parts, comps, req.name ?? "アセンブリ");
      } else {
        const colors = new Map(req.placements.map((p) => [p.name, p.color]));
        const items = [...placed(req.placements).map((x) => ({ ...x, color: colors.get(x.name) })), ...(req.withRoutes ? routeShapes() : [])];
        const iges = req.format === "iges" && items.length ? await exportIgesNative(items) : null;
        if (iges) {
          const buf = await new Blob([iges]).arrayBuffer();
          return { result: buf, transfer: [buf] };
        }
        blob = exportPlaced([...placed(req.placements).map((x) => ({ ...x, color: colors.get(x.name) })), ...(req.withRoutes ? routeShapes() : [])], req.format);
      }
      const buf = await blob.arrayBuffer();
      return { result: buf, transfer: [buf] };
    }
    case "stepAssembly":
      return { result: await importStepAssembly(req.text), transfer: [] };
    case "interference": {
      const shapes = placed(req.placements);
      const hits = interferences(shapes.map((x) => x.shape)).map((h) => ({ a: shapes[h.a].index, b: shapes[h.b].index, volume: h.volume }));
      return { result: hits.filter((h) => h.a !== h.b), transfer: [] };
    }
    case "interferenceEx": {
      const hits = interferenceEx(placed(req.placements), req.opts);
      const transfer: Transferable[] = [];
      for (const h of hits) if (h.mesh) transfer.push(h.mesh.positions.buffer, h.mesh.indices.buffer);
      return { result: hits, transfer };
    }
    case "routeBuild": {
      const res = buildRoutes(req.routes);
      const transfer: Transferable[] = [];
      for (const r of res) if (r.mesh) transfer.push(r.mesh.positions.buffer, r.mesh.normals.buffer, r.mesh.indices.buffer, r.mesh.faceRanges.buffer, r.mesh.edgePositions.buffer, r.mesh.edgeRanges.buffer);
      return { result: res, transfer };
    }
    case "routeInterference":
      return { result: routeInterference(placed(req.placements)), transfer: [] };
    case "rebuild": {
      const res = await eng.rebuild(req.features, req.captureBefore, { quality: req.quality, progressive: req.progressive });
      const transfer: Transferable[] = [];
      for (const b of [...res.bodies, ...(res.before ?? [])] as BodyMesh[])
        transfer.push(b.positions.buffer, b.normals.buffer, b.indices.buffer, b.faceRanges.buffer, b.edgePositions.buffer, b.edgeRanges.buffer);
      return { result: res, transfer };
    }
    case "remesh": {
      const res = eng.remesh(req.quality);
      const transfer: Transferable[] = [];
      for (const b of [...res.bodies, ...res.surfaces]) transfer.push(b.positions.buffer, b.normals.buffer, b.indices.buffer, b.faceRanges.buffer, b.edgePositions.buffer, b.edgeRanges.buffer);
      return { result: res, transfer };
    }
    case "export": {
      const blob = await eng.exportFileAsync(req.format, req.name, req.color);
      const buf = await blob.arrayBuffer();
      return { result: buf, transfer: [buf] };
    }
    case "massProps":
      return { result: eng.massProps(), transfer: [] };
    case "measure":
      return { result: eng.measure(req.a, req.b), transfer: [] };
    case "measureX": {
      const ps = "placements" in req.op ? req.op.placements : undefined;
      const ctx = { bodies: [...eng.bodies, ...eng.surfaces.map((s) => s.shape)], threads: eng.threads, placed: ps ? placed(ps) : undefined };
      return { result: runMeasure(ctx as never, req.op), transfer: [] };
    }
    case "hlr": {
      const shapes = req.placements ? placed(req.placements).map((x) => x.shape) : eng.bodies;
      return { result: req.views.map((v) => hlrProject(shapes, v)), transfer: [] };
    }
    case "extKernel": {
      if (req.load) await extKernel();
      const info: ExtKernelInfo = { available: !extKernelError(), loaded: !!extKernelIfLoaded(), error: extKernelError() || undefined };
      return { result: info, transfer: [] };
    }
    case "section": {
      // sources: components (placements) or the part's bodies
      const items = req.placements ? placed(req.placements) : eng.bodies.map((shape, index) => ({ shape, index }));
      const res = req.planes.map((pl) => {
        const r = sectionShapes(items.map((x) => x.shape), pl, req.deflection);
        // report component / body indices instead of shape indices
        return { ...r, source: r.source.map((i) => items[i].index), loopSource: r.loopSource.map((i) => items[i].index) };
      });
      return { result: res, transfer: [] };
    }
    case "projection":
      return { result: req.placements ? eng.projection(req.views, placed(req.placements).map((x) => x.shape)) : eng.projection(req.views), transfer: [] };
  }
}

self.onmessage = async (ev: MessageEvent<{ id: number; req: WorkerRequest }>) => {
  const { id, req } = ev.data;
  try {
    const { result, transfer } = await handle(req);
    (self as unknown as Worker).postMessage({ id, ok: true, result } satisfies WorkerResponse, transfer);
  } catch (e) {
    const msg = e instanceof Error ? e.message : typeof e === "number" ? "OpenCascade 例外が発生しました" : String(e);
    (self as unknown as Worker).postMessage({ id, ok: false, error: msg } satisfies WorkerResponse);
  }
};
