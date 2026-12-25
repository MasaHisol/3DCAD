// The application's single job manager (R5) and its pools.
import { JobManager, JobCancelledError, type JobContext } from "./manager";

export * from "./manager";

const cores = typeof navigator !== "undefined" ? Math.max(1, navigator.hardwareConcurrency || 2) : 2;
const deviceMB = typeof navigator !== "undefined" ? ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) * 1024 : 8192;

/**
 * Pools: `kernel` (the main geometry worker, one long job at a time — rebuild,
 * export, HLR), `analysis` (FEA solvers, own workers), `compute` (rules, misc).
 */
export const jobs = new JobManager({
  kernel: { concurrency: 1, memoryMB: Math.round(deviceMB * 0.5) },
  analysis: { concurrency: Math.max(1, Math.min(2, cores - 1)), memoryMB: Math.round(deviceMB * 0.4) },
  compute: { concurrency: Math.max(1, cores - 1), memoryMB: Math.round(deviceMB * 0.25) },
});

/**
 * Runs one request in a fresh dedicated worker: the worker is terminated when the
 * job ends or is cancelled (dedicated workers cannot be interrupted otherwise).
 * `onMessage` returns the result to finish, or undefined to keep waiting (progress).
 */
export function workerTask<T>(ctx: JobContext, make: () => Worker, post: (w: Worker) => void, onMessage: (data: unknown, w: Worker) => { done: T } | { error: string } | undefined): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (ctx.signal.aborted) return reject(new JobCancelledError());
    const w = make();
    const end = () => {
      w.terminate();
      ctx.signal.removeEventListener("abort", abort);
    };
    const abort = () => (end(), reject(new JobCancelledError()));
    ctx.signal.addEventListener("abort", abort, { once: true });
    w.onmessage = (e) => {
      const r = onMessage(e.data, w);
      if (!r) return;
      end();
      if ("done" in r) resolve(r.done);
      else reject(new Error(r.error));
    };
    w.onerror = (e) => (end(), reject(new Error(e.message || "ワーカーの異常終了")));
    post(w);
  });
}
