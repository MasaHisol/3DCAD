// Promise-based RPC to the geometry worker. Rebuild requests are coalesced:
// while one is running only the latest pending request is kept.
//
// The worker is supervised: if it dies (uncaught error, WebAssembly abort) or a main
// rebuild exceeds the watchdog, it is terminated and restarted, pending calls are
// rejected with KernelCrashError and `onRestart` lets the app rebuild its last good state.
import { jobs, JobCancelledError, type JobPriority } from "../core/jobs";
import type { ViewGeometry, ViewSpec, Interference, MassProps, MeasureResult, PickRef, Placement, ProjectionView, RebuildResult, RFeature, WorkerRequest, WorkerResponse } from "./protocol";

/** The geometry worker died or hung; it has been restarted and holds no models. */
export class KernelCrashError extends Error {
  readonly crashed = true;
}

/** Watchdog for the main part rebuild only (other calls, e.g. big exports, may legitimately run long). */
export const REBUILD_TIMEOUT_MS = 180_000;

let instances = 0;

export class KernelClient {
  private worker!: Worker;
  /**
   * Job pool of this worker (one long request at a time: the worker interleaves
   * async requests, so a rebuild must not run in the middle of an export).
   * The first client (the app's) is "kernel", assembly pool workers "kernel-2", …
   */
  readonly pool: string;
  /** Called after the worker was restarted (and initialised) following a crash. */
  onRestart: ((reason: string, cancelled?: boolean) => void) | null = null;
  restarts = 0;
  rebuildTimeoutMs = REBUILD_TIMEOUT_MS;
  private seq = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private rebuildRunning = false;
  private rebuildQueued: { features: RFeature[]; capture?: string; waiters: { resolve: (v: RebuildResult) => void; reject: (e: Error) => void }[] } | null = null;

  constructor() {
    const n = ++instances;
    this.pool = n === 1 ? "kernel" : `kernel-${n}`;
    if (n > 1) jobs.configure(this.pool, { concurrency: 1, memoryMB: jobs.pool("kernel").memoryMB });
    this.spawn();
  }

  private spawn() {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker = w;
    w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      const p = this.pending.get(ev.data.id);
      if (!p) return;
      this.pending.delete(ev.data.id);
      if (ev.data.ok) p.resolve(ev.data.result);
      else p.reject(new Error(ev.data.error));
    };
    // an uncaught error leaves OpenCascade in an unknown state: treat it as a crash
    w.onerror = (ev) => {
      console.error("geometry worker error", ev);
      ev.preventDefault?.();
      if (this.worker === w) this.restart(`ワーカーの異常終了${ev.message ? ` (${ev.message})` : ""}`);
    };
    w.onmessageerror = () => this.worker === w && this.restart("ワーカーとの通信エラー");
  }

  private initialised = false;

  /** A long kernel request as a job of the `kernel` pool (progress panel, cancel). */
  job<T>(title: string, req: WorkerRequest, priority: JobPriority = "background", timeoutMs = 0, memoryMB = 0): Promise<T> {
    return jobs.run({ title, pool: this.pool, priority, memoryMB, run: (ctx) => this.call<T>(req, timeoutMs, ctx.signal) });
  }

  /** Terminate the worker, fail everything in flight and start a fresh one. */
  restart(reason: string, cancelled = false) {
    if (!cancelled) this.restarts++;
    this.worker.terminate();
    const err = new KernelCrashError(`ジオメトリ カーネルが停止したため再起動しました: ${reason}`);
    const pend = [...this.pending.values()];
    this.pending.clear();
    this.spawn();
    pend.forEach((p) => p.reject(err));
    if (!this.initialised) return;
    this.call<boolean>({ kind: "init" })
      .then(() => this.onRestart?.(reason, cancelled))
      .catch((e) => console.error("geometry worker restart failed", e));
  }

  /** Test hook: behave as if the worker crashed. */
  simulateCrash() {
    this.restart("テスト用の強制終了");
  }

  /**
   * One request. With `signal`, aborting it while the request runs terminates the
   * worker (OpenCascade cannot be interrupted) and respawns it; the app then restores
   * its last good state through onRestart(reason, true).
   */
  /**
   * Called before every request that reads the current model (all but init / rebuild).
   * The viewer opens a part from its cached display meshes and builds the B-rep only
   * when something first needs it: this hook runs that deferred build.
   */
  beforeModelCall: (() => Promise<void>) | null = null;

  private call<T>(req: WorkerRequest, timeoutMs = 0, signal?: AbortSignal): Promise<T> {
    const hook = this.beforeModelCall;
    if (hook && req.kind !== "init" && req.kind !== "rebuild" && req.kind !== "extKernel") return hook().then(() => this.send<T>(req, timeoutMs, signal));
    return this.send<T>(req, timeoutMs, signal);
  }

  private send<T>(req: WorkerRequest, timeoutMs = 0, signal?: AbortSignal): Promise<T> {
    const id = ++this.seq;
    return new Promise<T>((resolve, reject) => {
      let timer = 0;
      const onAbort = () => {
        if (!this.pending.has(id)) return;
        this.pending.delete(id);
        reject(new JobCancelledError());
        this.restart("処理の取り消し", true);
      };
      if (signal?.aborted) return reject(new JobCancelledError());
      signal?.addEventListener("abort", onAbort, { once: true });
      const done = () => {
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      this.pending.set(id, { resolve: (v) => (done(), resolve(v as T)), reject: (e) => (done(), reject(e)) });
      if (timeoutMs > 0)
        timer = setTimeout(() => {
          if (this.pending.has(id)) this.restart(`${Math.round(timeoutMs / 1000)} 秒以内に応答がありません`);
        }, timeoutMs) as unknown as number;
      this.worker.postMessage({ id, req });
    });
  }

  async init(): Promise<boolean> {
    const r = await this.call<boolean>({ kind: "init" });
    this.initialised = true;
    return r;
  }

  /** Rebuild of an assembly part in its own engine (not coalesced). */
  rebuildKey(key: string, features: RFeature[], timeoutMs = 0): Promise<RebuildResult> {
    return this.job("部品の再構築", { kind: "rebuild", features, key }, "rebuild", timeoutMs);
  }
  /** Stop the worker for good (worker pool shrinking); pending calls fail. */
  dispose() {
    this.onRestart = null;
    this.worker.terminate();
    const err = new KernelCrashError("ジオメトリ カーネルを終了しました");
    const pend = [...this.pending.values()];
    this.pending.clear();
    pend.forEach((p) => p.reject(err));
  }
  dropEngine(key: string): Promise<boolean> {
    return this.call({ kind: "dropEngine", key });
  }
  exportAssembly(format: "step" | "stl" | "iges", placements: Placement[], withRoutes = false, name?: string, tree?: import("../assembly/nested/nested").ExportNode[]): Promise<ArrayBuffer> {
    return this.job(`${format.toUpperCase()} 書き出し (アセンブリ)`, { kind: "exportAssembly", format, placements, withRoutes, name, ...(tree ? { tree } : {}) });
  }
  /** STEP assembly -> one STEP part per product and the placed instances. */
  stepAssembly(text: string): Promise<import("./exchange").StepAssembly> {
    return this.call({ kind: "stepAssembly", text });
  }
  /** Exact hidden-line removal of the part (or placed assembly) for each view. */
  hlr(views: import("./hlr").HlrView[], placements?: Placement[]): Promise<import("./hlr").HlrResult[]> {
    return this.job("隠線処理", { kind: "hlr", views, placements }, "background");
  }
  /** Extended kernel state; `load` loads it now (otherwise it loads on first use). */
  extKernel(load = false): Promise<import("./protocol").ExtKernelInfo> {
    return this.call({ kind: "extKernel", load });
  }
  buildRoutes(routes: import("./route").RouteSolidSpec[]): Promise<import("./route").RouteSolidResult[]> {
    return this.call({ kind: "routeBuild", routes });
  }
  routeInterference(placements: Placement[]): Promise<{ route: string; comp: number; volume: number }[]> {
    return this.call({ kind: "routeInterference", placements });
  }
  interferenceEx(placements: Placement[], opts: import("./interferenceK").InterferenceExOptions): Promise<import("./interferenceK").InterferenceExHit[]> {
    return this.call({ kind: "interferenceEx", placements, opts });
  }
  interference(placements: Placement[]): Promise<Interference[]> {
    return this.call({ kind: "interference", placements });
  }
  /** Exact planar sections (kernel BRepAlgoAPI_Section) of the part or the placed components. */
  section(planes: import("../core/types").PlaneDef[], placements?: Placement[]): Promise<import("./section").SectionResult[]> {
    return this.call({ kind: "section", planes, placements });
  }
  drawViews(views: ViewSpec[], placements?: Placement[]): Promise<ViewGeometry[]> {
    return this.call({ kind: "drawViews", views, placements });
  }
  massPropsKey(key: string): Promise<MassProps> {
    return this.call({ kind: "massProps", key });
  }
  projectionPlaced(views: { name: string; dir: [number, number, number]; xAxis: [number, number, number] }[], placements: Placement[]): Promise<ProjectionView[]> {
    return this.call({ kind: "projection", views, placements });
  }

  /** Progressive display: large models come back coarse first (`refine` set; then call remesh). */
  progressive = true;

  /** Display meshes of the current model at another tessellation level. */
  remesh(quality: "coarse" | "normal" | "fine"): Promise<{ bodies: import("./protocol").BodyMesh[]; surfaces: import("./protocol").BodyMesh[] }> {
    return this.call({ kind: "remesh", quality });
  }

  rebuild(features: RFeature[], captureBefore?: string): Promise<RebuildResult> {
    return new Promise((resolve, reject) => {
      if (this.rebuildRunning) {
        if (!this.rebuildQueued) this.rebuildQueued = { features, waiters: [] };
        this.rebuildQueued.features = features;
        this.rebuildQueued.capture = captureBefore;
        this.rebuildQueued.waiters.push({ resolve, reject });
        return;
      }
      this.runRebuild(features, captureBefore, [{ resolve, reject }]);
    });
  }

  private async runRebuild(features: RFeature[], captureBefore: string | undefined, waiters: { resolve: (v: RebuildResult) => void; reject: (e: Error) => void }[]) {
    this.rebuildRunning = true;
    try {
      const r = await this.job<RebuildResult>("再構築", { kind: "rebuild", features, captureBefore, progressive: this.progressive }, "rebuild", this.rebuildTimeoutMs);
      waiters.forEach((w) => w.resolve(r));
    } catch (e) {
      waiters.forEach((w) => w.reject(e as Error));
    } finally {
      this.rebuildRunning = false;
      const q = this.rebuildQueued;
      this.rebuildQueued = null;
      if (q) this.runRebuild(q.features, q.capture, q.waiters);
    }
  }

  exportFile(format: "step" | "stl" | "brep" | "iges", name: string, color?: string): Promise<ArrayBuffer> {
    return this.job(`${format.toUpperCase()} 書き出し`, { kind: "export", format, name, color });
  }
  massProps(): Promise<MassProps> {
    return this.call({ kind: "massProps" });
  }
  /** Exact measurement (hole, thickness, distance, clearance, properties). */
  measureX<T>(op: import("../measure/types").MeasureOp): Promise<T> {
    return this.call({ kind: "measureX", op });
  }
  measure(a: PickRef, b?: PickRef): Promise<MeasureResult> {
    return this.call({ kind: "measure", a, b });
  }
  projection(views: { name: string; dir: [number, number, number]; xAxis: [number, number, number] }[]): Promise<ProjectionView[]> {
    return this.call({ kind: "projection", views });
  }
}
