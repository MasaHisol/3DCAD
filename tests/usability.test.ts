// 段階 8 操作性: suggestion ranking (selection rules + learned transitions), keymap conflicts,
// ribbon customisation, mouse preset mapping, settings export / import.
import { describe, expect, it } from "vitest";
import { COMMAND_DEFS, RIBBON_LAYOUT, shortcutCommand, setKeyOverrides } from "../src/commands/registry";
import { bind, conflictsFor, findConflicts, isBindable, rebindable, resetKey, shortcutOfEvent } from "../src/usability/keymap";
import { applyRibbonCustom, emptyRibbonCustom, moveCommand, MY_TAB_ID, parseRibbonCustom, setHidden, tabCommandIds } from "../src/usability/ribbonCustom";
import { emptyContext, emptyStats, learnedScore, parseStats, rankSuggestions, recordRun, searchScore } from "../src/usability/suggest";
import { defaultPrefs, exportPrefs, importPrefs, parsePrefs } from "../src/usability/prefs";
import { navModeFor, NAV_PRESETS } from "../src/viewer/viewport/navPresets";

const all = () => true;
const ids = (r: { id: string }[]) => r.map((x) => x.id);

describe("command suggestions", () => {
  it("planar face → sketch first", () => {
    const c = emptyContext("part");
    c.faces.planar = 1;
    c.hasModel = true;
    const r = rankSuggestions(c, emptyStats(), all);
    expect(r[0].id).toBe("sketch");
    expect(ids(r)).toContain("pushpull");
    expect(r.length).toBeLessThanOrEqual(5);
  });
  it("circular edge → fillet / chamfer", () => {
    const c = emptyContext("part");
    c.edges.circular = 1;
    expect(ids(rankSuggestions(c, emptyStats(), all)).slice(0, 2)).toEqual(["fillet", "chamfer"]);
  });
  it("selected sketch feature → extrude, after sketch finish → extrude", () => {
    const c = emptyContext("part");
    c.features = ["sketch"];
    expect(rankSuggestions(c, emptyStats(), all)[0].id).toBe("extrude");
    const d = emptyContext("part");
    d.last = "sk-finish";
    d.hasModel = false;
    expect(ids(rankSuggestions(d, emptyStats(), all))).toContain("extrude");
  });
  it("empty sketch → drawing tools; drawn sketch → dimension", () => {
    const c = emptyContext("sketch");
    expect(ids(rankSuggestions(c, emptyStats(), all))).toEqual(expect.arrayContaining(["sk-rect", "sk-line", "sk-circle"]));
    c.sketchEntities = 4;
    c.sketchSelected = 1;
    expect(rankSuggestions(c, emptyStats(), all)[0].id).toBe("sk-dimension");
  });
  it("unavailable commands are left out", () => {
    const c = emptyContext("part");
    c.faces.planar = 1;
    expect(ids(rankSuggestions(c, emptyStats(), (id) => id !== "sketch"))).not.toContain("sketch");
  });
  it("learned transitions: after repeating A→B, B ranks first after A", () => {
    const s = emptyStats();
    for (let i = 0; i < 4; i++) recordRun(recordRun(s, "fit"), "home");
    recordRun(s, "fit");
    expect(s.last).toBe("fit");
    expect(learnedScore(s, "fit", "home")).toBeCloseTo(3);
    const c = emptyContext("part");
    c.last = "fit";
    c.faces.planar = 1; // rules alone say sketch
    expect(rankSuggestions(c, s, all)[0].id).toBe("home");
    // one observation is not yet a habit
    const one = recordRun(recordRun(emptyStats(), "fit"), "home");
    recordRun(one, "fit");
    expect(rankSuggestions(c, one, all)[0].id).toBe("sketch");
  });
  it("counts are halved past the cap; stats are repaired on load", () => {
    const s = emptyStats();
    for (let i = 0; i < 30; i++) recordRun(recordRun(s, "a"), "b");
    expect(Object.values(s.trans.a).reduce((x, y) => x + y, 0)).toBeLessThanOrEqual(30);
    recordRun(s, "a", 10);
    expect(s.trans.b.a).toBe(15); // 30 + 1 > 10: halved
    expect(parseStats({ counts: { x: 2, y: "bad" }, trans: { x: { y: 1 } }, last: 3 })).toEqual({ v: 1, counts: { x: 2 }, trans: { x: { y: 1 } }, last: null });
  });
  it("search score: text match first, then suggestion / usage", () => {
    const base = { where: "", usage: 0, suggested: 0 };
    expect(searchScore({ ...base, label: "押し出し", q: "押し" })).toBeGreaterThan(searchScore({ ...base, label: "プレス/プル 押し", q: "押し", usage: 100 }));
    expect(searchScore({ ...base, label: "フィレット", q: "", suggested: 1.4 })).toBeGreaterThan(searchScore({ ...base, label: "面取り", q: "" }));
    expect(searchScore({ ...base, label: "穴", q: "fillet" })).toBe(-1);
    expect(searchScore({ ...base, label: "穴", q: "hole", keywords: ["hole"] })).toBeGreaterThan(0);
  });
});

describe("keymap", () => {
  it("event → shortcut text", () => {
    const e = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
    expect(shortcutOfEvent({ ...e, key: "u" })).toBe("U");
    expect(shortcutOfEvent({ ...e, key: "K", ctrlKey: true, shiftKey: true })).toBe("Ctrl+Shift+K");
    expect(shortcutOfEvent({ ...e, key: "u", ctrlKey: true })).toBeNull();
    expect(shortcutOfEvent({ ...e, key: "F5" })).toBeNull();
    expect(isBindable("Ctrl+Shift+Q") && isBindable("") && !isBindable("Ctrl+Q")).toBe(true);
  });
  it("defaults have no conflicts; rebinding detects and steals", () => {
    expect(findConflicts(COMMAND_DEFS, {})).toEqual([]);
    // E is 押し出し in the part environment
    expect(conflictsFor(COMMAND_DEFS, {}, "measure", "E")).toEqual(["extrude"]);
    const o = bind(COMMAND_DEFS, {}, "measure", "E");
    expect(findConflicts(COMMAND_DEFS, o)).toEqual([{ env: "part", key: "E", ids: ["extrude", "measure"] }]);
    const stolen = bind(COMMAND_DEFS, {}, "measure", "E", true);
    expect(stolen).toEqual({ measure: "E", extrude: "" });
    expect(findConflicts(COMMAND_DEFS, stolen)).toEqual([]);
    // the sketch C (円) does not conflict with a part command
    expect(conflictsFor(COMMAND_DEFS, {}, "measure", "C")).toEqual([]);
    expect(conflictsFor(COMMAND_DEFS, {}, "measure", "I")).toEqual(["reserved"]);
    expect(findConflicts(COMMAND_DEFS, { measure: "I" })[0].reserved).toBe(true);
    // binding back to the default removes the override
    expect(bind(COMMAND_DEFS, { measure: "U" }, "measure", "M")).toEqual({});
    expect(resetKey({ a: "X", b: "Y" }, "a")).toEqual({ b: "Y" });
    expect(() => bind(COMMAND_DEFS, {}, "measure", "F5")).toThrow();
    expect(rebindable(COMMAND_DEFS.find((d) => d.id === "undo")!)).toBe(false);
  });
  it("the registry shortcut table follows the overrides", () => {
    const ev = { key: "u", ctrlKey: false, metaKey: false, shiftKey: false };
    expect(shortcutCommand("part", ev)).toBeUndefined();
    setKeyOverrides({ measure: "U" });
    expect(shortcutCommand("part", ev)?.id).toBe("measure");
    expect(shortcutCommand("part", { ...ev, key: "m" })).toBeUndefined();
    setKeyOverrides({});
    expect(shortcutCommand("part", { ...ev, key: "m" })?.id).toBe("measure");
  });
});

describe("ribbon customisation", () => {
  const model = RIBBON_LAYOUT.find((t) => t.id === "model")!;
  it("hides, reorders and adds the user tab", () => {
    let c = setHidden(emptyRibbonCustom(), "model", "fillet", true);
    let out = applyRibbonCustom(RIBBON_LAYOUT, c);
    expect(tabCommandIds(out.find((t) => t.id === "model")!)).not.toContain("fillet");
    expect(tabCommandIds(out.find((t) => t.id === "model")!).length).toBe(tabCommandIds(model).length - 1);
    // the same command in other tabs stays
    c = setHidden(c, "model", "fillet", false);
    expect(c.hidden).toEqual([]);
    c = moveCommand(c, model, "fillet", -1);
    out = applyRibbonCustom(RIBBON_LAYOUT, c);
    const fix = out.find((t) => t.id === "model")!.panels.find((p) => p.title === "修正")!;
    expect(fix.items.slice(0, 3)).toEqual(["hole", "fillet", "thread"]);
    expect(out.some((t) => t.id === MY_TAB_ID)).toBe(false);
    out = applyRibbonCustom(RIBBON_LAYOUT, { ...c, myTab: ["measure", "extrude"] });
    expect(tabCommandIds(out[out.length - 1])).toEqual(["measure", "extrude"]);
    expect(parseRibbonCustom({ hidden: ["a", 1], order: { x: ["b"] }, myTab: "bad" })).toEqual({ hidden: ["a"], order: { x: ["b"] }, myTab: [] });
  });
});

describe("mouse presets", () => {
  const mid = { button: 1, buttons: 4, shiftKey: false, ctrlKey: false };
  it("maps buttons per preset", () => {
    expect(navModeFor("inventor", mid)).toBe("pan");
    expect(navModeFor("inventor", { ...mid, shiftKey: true })).toBe("orbit");
    expect(navModeFor("solidworks", mid)).toBe("orbit");
    expect(navModeFor("solidworks", { ...mid, ctrlKey: true })).toBe("pan");
    expect(navModeFor("solidworks", { ...mid, shiftKey: true })).toBe("zoom");
    expect(navModeFor("creo", { ...mid, ctrlKey: true })).toBe("zoom");
    expect(navModeFor("catia", mid)).toBe("pan");
    expect(navModeFor("catia", { ...mid, buttons: 5 })).toBe("orbit");
    expect(navModeFor("catia", { button: 0, buttons: 5, shiftKey: false, ctrlKey: false })).toBe("orbit");
    expect(navModeFor("catia", { ...mid, ctrlKey: true })).toBe("zoom");
    expect(navModeFor("onshape", { button: 2, buttons: 2, shiftKey: false, ctrlKey: false })).toBe("orbit");
    expect(navModeFor("inventor", { button: 0, buttons: 1, shiftKey: false, ctrlKey: false })).toBeNull();
    expect(NAV_PRESETS.map((p) => p.id)).toEqual(["inventor", "fusion", "solidworks", "creo", "onshape", "catia"]);
  });
});

describe("settings export / import", () => {
  it("round-trips and rejects other files", () => {
    const p = { ...defaultPrefs(), nav: "catia" as const, invertWheel: true, keys: { measure: "U" }, ribbon: { hidden: ["model:fillet"], order: {}, myTab: ["measure"] }, suggest: false };
    expect(importPrefs(exportPrefs(p))).toEqual(p);
    expect(() => importPrefs("{")).toThrow("JSON");
    expect(() => importPrefs('{"format":"x"}')).toThrow();
    // old settings ({nav, invertWheel}) still load
    expect(parsePrefs({ nav: "solidworks", invertWheel: true })).toEqual({ ...defaultPrefs(), nav: "solidworks", invertWheel: true });
    expect(parsePrefs({ nav: "bogus", keys: { a: "F5", b: "Q" } })).toEqual({ ...defaultPrefs(), keys: { b: "Q" } });
  });
});
