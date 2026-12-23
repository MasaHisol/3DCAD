import { describe, expect, it } from "vitest";
import { JobManager, isCancel } from "../src/core/jobs/manager";

const defer = () => {
  let resolve!: (v: string) => void;
  const p = new Promise<string>((r) => (resolve = r));
  return { p, resolve };
};

describe("job manager", () => {
  it("runs queued jobs by priority within the pool's concurrency", async () => {
    const m = new JobManager({ k: { concurrency: 1, memoryMB: 100 } });
    const order: string[] = [];
    const first = defer();
    const a = m.run({ title: "a", pool: "k", run: () => (order.push("a"), first.p) });
    const bg = m.run({ title: "bg", pool: "k", priority: "background", run: async () => (order.push("bg"), "bg") });
    const re = m.run({ title: "re", pool: "k", priority: "rebuild", run: async () => (order.push("re"), "re") });
    const ia = m.run({ title: "ia", pool: "k", priority: "interactive", run: async () => (order.push("ia"), "ia") });
    expect(m.list().map((j) => j.state)).toEqual(["running", "queued", "queued", "queued"]);
    first.resolve("a");
    await Promise.all([a, bg, re, ia]);
    expect(order).toEqual(["a", "ia", "re", "bg"]);
    expect(m.list()).toEqual([]);
  });
  it("cancels running and queued jobs through the signal", async () => {
    const m = new JobManager({ k: { concurrency: 1, memoryMB: 100 } });
    let seen: AbortSignal | null = null;
    const h1 = m.submit({ title: "long", pool: "k", run: (ctx) => ((seen = ctx.signal), new Promise<string>(() => {})) });
    const h2 = m.submit({ title: "queued", pool: "k", run: async () => "x" });
    h2.cancel();
    h1.cancel();
    await expect(h1.promise).rejects.toSatisfy(isCancel);
    await expect(h2.promise).rejects.toSatisfy(isCancel);
    expect(seen!.aborted).toBe(true);
    expect(m.history.map((j) => j.state)).toEqual(["cancelled", "cancelled"]);
  });
  it("memory cap: refuses too big jobs, queues when the pool is full", async () => {
    const m = new JobManager({ k: { concurrency: 4, memoryMB: 100 } });
    await expect(m.run({ title: "huge", pool: "k", memoryMB: 200, run: async () => 1 })).rejects.toThrow(/メモリ上限/);
    const d = defer();
    const a = m.run({ title: "a", pool: "k", memoryMB: 70, run: () => d.p });
    const b = m.run({ title: "b", pool: "k", memoryMB: 50, run: async () => "b" });
    expect(m.list().find((j) => j.title === "b")!.state).toBe("queued");
    d.resolve("a");
    expect(await b).toBe("b");
    await a;
  });
  it("reports progress to subscribers", async () => {
    const m = new JobManager();
    const texts: string[] = [];
    m.subscribe((l) => l[0]?.text && texts.push(l[0].text));
    await m.run({ title: "p", pool: "x", run: async (ctx) => (ctx.progress(0.5, "半分"), 1) });
    expect(texts).toContain("半分");
  });
});
