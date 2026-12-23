// R5: one job manager for every compute thread (geometry kernel, FEA, rules, exports).
// Jobs run in named pools with a concurrency and a memory cap; queued jobs start
// in priority order (interactive > rebuild > background, then FIFO). Every job gets
// an AbortSignal (cancel) and a progress callback; listeners (the job indicator)
// see the list change.

export type JobPriority = "interactive" | "rebuild" | "background";
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";

const RANK: Record<JobPriority, number> = { interactive: 0, rebuild: 1, background: 2 };

export interface PoolConfig {
  /** Jobs running at the same time. */
  concurrency: number;
  /** Sum of the running jobs' memory estimates (MB) allowed in the pool. */
  memoryMB: number;
}

export interface JobContext {
  signal: AbortSignal;
  /** 0..1 (or undefined = indeterminate) and an optional status text. */
  progress(fraction: number | undefined, text?: string): void;
}

export interface JobSpec<T> {
  title: string;
  pool: string;
  priority?: JobPriority;
  /** Memory estimate (MB); a job bigger than the pool cap is refused. */
  memoryMB?: number;
  /** Not cancellable from the UI (still aborted on dispose). */
  uncancellable?: boolean;
  /** External signal: aborting it cancels the job. */
  signal?: AbortSignal;
  run(ctx: JobContext): Promise<T>;
}

export interface JobInfo {
  id: number;
  title: string;
  pool: string;
  priority: JobPriority;
  state: JobState;
  progress?: number;
  text?: string;
  memoryMB: number;
  cancellable: boolean;
  started?: number;
}

export class JobCancelledError extends Error {
  readonly cancelled = true;
  constructor(msg = "取り消しました") {
    super(msg);
    this.name = "AbortError";
  }
}
export class JobMemoryError extends Error {}

export const isCancel = (e: unknown) => !!e && typeof e === "object" && ((e as { cancelled?: boolean }).cancelled === true || (e as { name?: string }).name === "AbortError");

interface Entry {
  info: JobInfo;
  ctrl: AbortController;
  start: () => void;
  seq: number;
}

export interface JobHandle<T> {
  id: number;
  promise: Promise<T>;
  cancel(): void;
}

export class JobManager {
  private pools = new Map<string, PoolConfig>();
  private queued: Entry[] = [];
  private running: Entry[] = [];
  private seq = 0;
  private listeners = new Set<(jobs: JobInfo[]) => void>();
  /** Finished jobs kept for the panel (latest last). */
  history: JobInfo[] = [];

  constructor(pools: Record<string, PoolConfig> = {}) {
    for (const [k, v] of Object.entries(pools)) this.pools.set(k, v);
  }

  configure(pool: string, cfg: Partial<PoolConfig>) {
    this.pools.set(pool, { ...this.pool(pool), ...cfg });
    this.pump();
  }
  pool(name: string): PoolConfig {
    return this.pools.get(name) ?? { concurrency: 2, memoryMB: 2048 };
  }

  /** Active (queued + running) jobs. */
  list(): JobInfo[] {
    return [...this.running, ...this.queued].map((e) => ({ ...e.info }));
  }
  subscribe(fn: (jobs: JobInfo[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    const l = this.list();
    this.listeners.forEach((f) => f(l));
  }

  submit<T>(spec: JobSpec<T>): JobHandle<T> {
    const cfg = this.pool(spec.pool);
    const mem = spec.memoryMB ?? 0;
    const id = ++this.seq;
    if (mem > cfg.memoryMB) {
      const err = new JobMemoryError(`メモリ上限を超えるため実行できません (${spec.title}: 約 ${Math.round(mem)} MB > 上限 ${cfg.memoryMB} MB)`);
      return { id, promise: Promise.reject(err), cancel: () => {} };
    }
    const ctrl = new AbortController();
    const info: JobInfo = { id, title: spec.title, pool: spec.pool, priority: spec.priority ?? "background", state: "queued", memoryMB: mem, cancellable: !spec.uncancellable };
    let resolve!: (v: T) => void, reject!: (e: Error) => void;
    const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
    const entry: Entry = {
      info,
      ctrl,
      seq: id,
      start: () => {
        info.state = "running";
        info.started = performance.now();
        const ctx: JobContext = {
          signal: ctrl.signal,
          progress: (f, text) => {
            info.progress = f;
            if (text !== undefined) info.text = text;
            this.emit();
          },
        };
        let p: Promise<T>;
        try {
          p = spec.run(ctx);
        } catch (e) {
          p = Promise.reject(e);
        }
        // a cancelled job settles at once even if the worker is still unwinding
        const aborted = new Promise<never>((_, rej) => {
          if (ctrl.signal.aborted) rej(new JobCancelledError());
          ctrl.signal.addEventListener("abort", () => rej(new JobCancelledError()), { once: true });
        });
        Promise.race([p, aborted]).then(
          (v) => this.finish(entry, "done", () => resolve(v)),
          (e: Error) => this.finish(entry, ctrl.signal.aborted || isCancel(e) ? "cancelled" : "failed", () => reject(ctrl.signal.aborted && !isCancel(e) ? new JobCancelledError() : e)),
        );
      },
    };
    spec.signal?.addEventListener("abort", () => this.cancel(id), { once: true });
    if (spec.signal?.aborted) {
      info.state = "cancelled";
      return { id, promise: Promise.reject(new JobCancelledError()), cancel: () => {} };
    }
    // reject queued-then-cancelled jobs too
    ctrl.signal.addEventListener("abort", () => {
      const i = this.queued.indexOf(entry);
      if (i >= 0) {
        this.queued.splice(i, 1);
        this.finish(entry, "cancelled", () => reject(new JobCancelledError()));
      }
    });
    this.queued.push(entry);
    this.queued.sort((a, b) => RANK[a.info.priority] - RANK[b.info.priority] || a.seq - b.seq);
    this.pump();
    this.emit();
    return { id, promise, cancel: () => this.cancel(id) };
  }

  /** Convenience: submit and await. */
  run<T>(spec: JobSpec<T>): Promise<T> {
    return this.submit(spec).promise;
  }

  cancel(id: number) {
    const e = [...this.running, ...this.queued].find((x) => x.info.id === id);
    if (e && !e.ctrl.signal.aborted) e.ctrl.abort();
  }
  cancelAll() {
    [...this.queued, ...this.running].forEach((e) => e.info.cancellable && e.ctrl.abort());
  }

  private finish(e: Entry, state: JobState, settle: () => void) {
    if (e.info.state === "done" || e.info.state === "failed" || e.info.state === "cancelled") return;
    e.info.state = state;
    const i = this.running.indexOf(e);
    if (i >= 0) this.running.splice(i, 1);
    this.history.push({ ...e.info });
    if (this.history.length > 50) this.history.shift();
    settle();
    this.pump();
    this.emit();
  }

  private pump() {
    for (let k = 0; k < this.queued.length; k++) {
      const e = this.queued[k];
      const cfg = this.pool(e.info.pool);
      const inPool = this.running.filter((r) => r.info.pool === e.info.pool);
      const mem = inPool.reduce((s, r) => s + r.info.memoryMB, 0);
      if (inPool.length >= cfg.concurrency || mem + e.info.memoryMB > cfg.memoryMB) continue;
      this.queued.splice(k--, 1);
      this.running.push(e);
      e.start();
    }
  }
}
