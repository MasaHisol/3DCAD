// 段階 2.5 R3: one transaction model for document and view undo (src/core/history.ts).
import { beforeAll, describe, expect, it } from "vitest";
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { History, recordEntries, statePatch, undoHintViolation } from "../src/core/history";
import { Store } from "../src/core/store";
import { COMMAND_DEFS } from "../src/commands/registry";
import { GeometryEngine } from "../src/kernel/geometry";
import { signature } from "../src/kernel/verifyRebuild";
import type { RFeature } from "../src/kernel/protocol";
import { edit, longModel, nudge } from "./helpers/longModel";

type Doc = { n: number; notes: string[] };

/** A store plus a view state recorded into the same history (like ViewController.op). */
function setup() {
  const st = new Store<Doc>({ n: 0, notes: [] });
  const view = { hidden: [] as string[] };
  const viewOp = (label: string, hidden: string[], key?: string) => {
    const before = view.hidden;
    view.hidden = hidden;
    st.history.add(label, statePatch("view", before, hidden, (s) => (view.hidden = s)), key);
  };
  return { st, view, viewOp };
}

describe("transactions", () => {
  it("nested transactions merge into one entry", () => {
    const { st, view, viewOp } = setup();
    st.transaction("outer", () => {
      st.mutate("a", (d) => (d.n = 1));
      st.transaction("inner", () => {
        st.mutate("b", (d) => (d.n = 2));
        viewOp("hide", ["x"]);
      });
      st.mutate("c", (d) => d.notes.push("m"));
    });
    expect(st.history.size).toBe(1);
    expect(st.history.peekUndo()!.label).toBe("outer");
    expect(st.history.domains()).toEqual(["doc", "view"]);
    st.undo();
    expect(st.doc).toEqual({ n: 0, notes: [] });
    expect(view.hidden).toEqual([]);
    st.redo();
    expect(st.doc).toEqual({ n: 2, notes: ["m"] });
    expect(view.hidden).toEqual(["x"]);
  });

  it("abort reverts the transaction and records nothing", () => {
    const { st, view, viewOp } = setup();
    st.mutate("keep", (d) => (d.n = 5));
    st.begin("tx");
    st.mutate("a", (d) => (d.n = 6));
    viewOp("hide", ["y"]);
    st.abort();
    expect(st.doc.n).toBe(5);
    expect(view.hidden).toEqual([]);
    expect(st.history.size).toBe(1);
    expect(() => st.transaction("throws", () => (st.mutate("x", (d) => (d.n = 9)), (() => { throw new Error("no"); })()))).toThrow("no");
    expect(st.doc.n).toBe(5);
    expect(st.history.size).toBe(1);
  });

  it("an inner abort keeps the outer transaction's changes", () => {
    const { st } = setup();
    st.begin("outer");
    st.mutate("a", (d) => (d.n = 1));
    st.begin("inner");
    st.mutate("b", (d) => (d.n = 2));
    st.abort();
    st.commit();
    expect(st.doc.n).toBe(1);
    expect(st.history.size).toBe(1);
    st.undo();
    expect(st.doc.n).toBe(0);
  });

  it("no undo while a transaction is open", () => {
    const { st } = setup();
    st.mutate("a", (d) => (d.n = 1));
    st.begin("t");
    expect(st.canUndo()).toBe(false);
    st.commit();
    expect(st.canUndo()).toBe(true);
  });
});

describe("coalescing and memory bound", () => {
  it("rapid edits with the same key become one step; a pause starts a new one", () => {
    const { st } = setup();
    let t = 1000;
    st.history.now = () => t;
    for (let i = 1; i <= 10; i++, t += 50) st.mutate("slider", (d) => (d.n = i), false, { coalesce: "n" });
    expect(st.history.size).toBe(1);
    t += 5000;
    st.mutate("slider", (d) => (d.n = 20), false, { coalesce: "n" });
    expect(st.history.size).toBe(2);
    st.undo();
    expect(st.doc.n).toBe(10);
    st.undo();
    expect(st.doc.n).toBe(0);
    st.redo();
    expect(st.doc.n).toBe(10);
  });

  it("view drags coalesce keeping the first before and the last after", () => {
    const { st, view, viewOp } = setup();
    viewOp("t", ["a"], "drag");
    viewOp("t", ["a", "b"], "drag");
    viewOp("t", ["a", "b", "c"], "drag");
    expect(st.history.size).toBe(1);
    st.undo();
    expect(view.hidden).toEqual([]);
    st.redo();
    expect(view.hidden).toEqual(["a", "b", "c"]);
  });

  it("a different key, or an undo in between, does not merge", () => {
    const { st } = setup();
    st.mutate("a", (d) => (d.n = 1), false, { coalesce: "a" });
    st.mutate("b", (d) => (d.n = 2), false, { coalesce: "b" });
    expect(st.history.size).toBe(2);
    st.undo();
    st.redo();
    st.mutate("b", (d) => (d.n = 3), false, { coalesce: "b" });
    expect(st.history.size).toBe(3);
  });

  it("bounds the history by count and by approximate bytes", () => {
    const h = new History({ maxEntries: 5 });
    for (let i = 0; i < 12; i++) h.add(String(i), statePatch("view", i, i + 1, () => {}));
    expect(h.size).toBe(5);
    expect(h.labels()).toEqual(["7", "8", "9", "10", "11"]);
    const st = new Store<{ s: string }>({ s: "" });
    st.history.limits.maxBytes = 100_000;
    for (let i = 0; i < 50; i++) st.mutate("big", (d) => (d.s = "x".repeat(5000) + i));
    expect(st.history.totalBytes).toBeLessThanOrEqual(100_000);
    expect(st.history.size).toBeLessThan(50);
    expect(st.history.size).toBeGreaterThan(1);
  });
});

describe("mixed document + view sequences", () => {
  it("undo / redo in exact reverse / forward order across domains", () => {
    const { st, view, viewOp } = setup();
    const trace = () => `${st.doc.n}|${st.doc.notes.join(",")}|${view.hidden.join(",")}`;
    const states = [trace()];
    st.mutate("edit 1", (d) => (d.n = 1));
    states.push(trace());
    viewOp("hide a", ["a"]);
    states.push(trace());
    st.mutate("note", (d) => d.notes.push("m1"));
    states.push(trace());
    viewOp("hide b", ["a", "b"]);
    states.push(trace());
    st.mutate("edit 2", (d) => (d.n = 2));
    states.push(trace());
    for (let i = states.length - 2; i >= 0; i--) {
      st.undo();
      expect(trace()).toBe(states[i]);
    }
    expect(st.canUndo()).toBe(false);
    for (let i = 1; i < states.length; i++) {
      st.redo();
      expect(trace()).toBe(states[i]);
    }
    // back and forth
    st.undo();
    st.undo();
    st.redo();
    expect(trace()).toBe(states[4]);
  });

  it("only document steps emit undo / redo (a view step does not trigger a rebuild)", () => {
    const { st, viewOp } = setup();
    const ev: string[] = [];
    st.on((r) => ev.push(r));
    st.mutate("e", (d) => (d.n = 1));
    viewOp("v", ["a"]);
    ev.length = 0;
    st.undo();
    st.undo();
    st.redo();
    expect(ev).toEqual(["undo", "redo"]);
  });
});

describe("viewer mode and dirty flag", () => {
  it("view-only undo never marks the document modified and stops at a document step", () => {
    const { st, view, viewOp } = setup();
    st.mutate("e", (d) => (d.n = 1));
    st.dirty = false; // saved
    viewOp("v1", ["a"]);
    viewOp("v2", ["a", "b"]);
    expect(st.dirty).toBe(false);
    expect(st.undo(true)?.label).toBe("v2");
    expect(st.undo(true)?.label).toBe("v1");
    expect(view.hidden).toEqual([]);
    expect(st.canUndo(true)).toBe(false);
    expect(st.undo(true)).toBeNull(); // the document edit stays
    expect(st.doc.n).toBe(1);
    expect(st.redo(true)?.label).toBe("v1");
    expect(st.dirty).toBe(false);
    // the editing mode undoes document steps and marks the file modified
    st.undo();
    st.undo();
    expect(st.doc.n).toBe(0);
    expect(st.dirty).toBe(true);
  });

  it("loading a document clears its history (view steps included)", () => {
    const { st, viewOp } = setup();
    st.mutate("e", (d) => (d.n = 1));
    viewOp("v", ["a"]);
    st.reset({ n: 0, notes: [] });
    expect(st.canUndo()).toBe(false);
    expect(st.canRedo()).toBe(false);
  });
});

describe("environment switch rule: per-document histories", () => {
  it("a part edited in place and its assembly keep separate histories", () => {
    const part = new Store<Doc>({ n: 0, notes: [] });
    const asm = new Store<Doc>({ n: 100, notes: [] });
    asm.mutate("mate", (d) => (d.n = 101));
    part.mutate("extrude", (d) => (d.n = 1));
    asm.history.add("hide comp", statePatch("view", 0, 1, () => {}));
    // Ctrl+Z in the part environment works on the part only
    part.undo();
    expect(part.doc.n).toBe(0);
    expect(asm.doc.n).toBe(101);
    expect(asm.history.labels()).toEqual(["mate", "hide comp"]);
  });
});

describe("command registry undo hints", () => {
  it("checks the number and kind of recorded steps", () => {
    const { st, viewOp } = setup();
    expect(undoHintViolation("document", recordEntries(() => st.mutate("x", (d) => (d.n = 1))))).toBeNull();
    expect(undoHintViolation("document", recordEntries(() => (st.mutate("x", (d) => (d.n = 2)), st.mutate("y", (d) => (d.n = 3)))))).toMatch(/2 steps/);
    expect(undoHintViolation("document", recordEntries(() => st.transaction("t", () => (st.mutate("x", (d) => (d.n = 2)), st.mutate("y", (d) => (d.n = 3))))))).toBeNull();
    expect(undoHintViolation("view", recordEntries(() => viewOp("v", ["a"])))).toBeNull();
    expect(undoHintViolation("view", recordEntries(() => st.mutate("x", (d) => (d.n = 4))))).toMatch(/changes the document/);
    expect(undoHintViolation("none", recordEntries(() => viewOp("v", ["b"])))).toMatch(/none/);
    expect(undoHintViolation("none", recordEntries(() => {}))).toBeNull();
  });

  it("every command declares a hint the checker understands", () => {
    for (const d of COMMAND_DEFS) expect(["command", "document", "view", "none"]).toContain(d.undo);
  });
});

// ------------------------------------------- kernel cache after undo / redo ---

beforeAll(async () => {
  const OC = await (opencascade as unknown as () => Promise<unknown>)();
  setOC(OC as never);
}, 60000);

describe("incremental rebuild after undo / redo", () => {
  it("documents restored by undo / redo rebuild from the cache and match a full rebuild", async () => {
    const st = new Store<{ features: RFeature[] }>({ features: longModel(10) });
    const eng = new GeometryEngine();
    const full = async (fs: RFeature[]) => {
      const e = new GeometryEngine();
      const s = signature(e, await e.rebuild(fs));
      e.dispose();
      return s;
    };
    const step = async () => {
      const r = await eng.rebuild(st.doc.features);
      expect(r.errors).toEqual({});
      expect(signature(eng, r)).toEqual(await full(st.doc.features));
      return r.stats!;
    };
    await step();
    const ids = st.doc.features.map((f) => f.id);
    st.mutate("edit last", (d) => (d.features = edit(d.features, "last", (f) => nudge(f))));
    await step();
    st.mutate("edit mid", (d) => (d.features = edit(d.features, ids[5], (f) => nudge(f))));
    expect((await step()).first).toBe(5);
    // every state reached by undo / redo was built before: served from the cache, nothing recomputed
    st.undo();
    expect((await step()).first).toBe(ids.length);
    st.undo();
    expect((await step()).first).toBe(ids.length);
    st.redo();
    st.redo();
    expect((await step()).first).toBe(ids.length);
    // a new edit after undo still recomputes only from the edited feature
    st.undo();
    st.mutate("edit mid 2", (d) => (d.features = edit(d.features, ids[6], (f) => nudge(f, 2))));
    expect((await step()).first).toBe(6);
    eng.dispose();
  }, 300000);
});
