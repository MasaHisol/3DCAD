// Stage 2.5 R2: every ribbon / menu / viewer entry refers to a registered command, every command
// has help, and ids and shortcuts are unique (shortcuts within an environment).
import { describe, expect, it } from "vitest";
import { COMMAND_DEFS, RIBBON_LAYOUT, getCommandDef, layoutCommandIds, shortcutCommand, shortcutTable, type CommandDef, type CommandEnv } from "../src/commands/registry";
import { MENUS } from "../src/commands/registry/menus";
import { HELP_PAGES } from "../src/help/content";
import { EDIT_ONLY, VIEWER_PANELS, viewerCommandIds } from "../src/ui/viewerMode";

const ENVS: CommandEnv[] = ["part", "sketch", "assembly", "drawing"];

describe("command registry", () => {
  it("has unique command ids", () => {
    const ids = COMMAND_DEFS.map((d) => d.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(ids.length).toBeGreaterThan(190);
  });

  it("ribbon layout refers to registered commands, each command placed in the ribbon", () => {
    const placed = layoutCommandIds();
    for (const id of placed) expect(getCommandDef(id), id).toBeTruthy();
    const tabs = RIBBON_LAYOUT.map((t) => t.id);
    expect(new Set(tabs).size).toBe(tabs.length);
    // every ribbon command has a place (search-only and viewer-only commands have none)
    const unplaced = COMMAND_DEFS.filter((d) => d.ribbon !== false && !d.viewerOnly && !placed.includes(d.id)).map((d) => d.id);
    expect(unplaced).toEqual([]);
    // a command is placed once per tab
    for (const t of RIBBON_LAYOUT) {
      const ids = t.panels.flatMap((p) => p.items.flatMap((it) => (typeof it === "object" && "stack" in it ? it.stack : [it]))).map((r) => (typeof r === "string" ? r : r.id));
      expect(ids.filter((id, i) => ids.indexOf(id) !== i), t.id).toEqual([]);
    }
  });

  it("placements in a tab belong to that tab's environment", () => {
    for (const t of RIBBON_LAYOUT)
      for (const id of t.panels.flatMap((p) => p.items.flatMap((it) => (typeof it === "object" && "stack" in it ? it.stack : [it]))).map((r) => (typeof r === "string" ? r : r.id))) {
        const d = getCommandDef(id)!;
        if (t.env) expect(d.envs === "all" || d.envs.includes(t.env), `${id} in tab ${t.id}`).toBe(true);
        else expect(d.envs, `${id} in tab ${t.id}`).toBe("all");
      }
  });

  it("menus refer to registered commands", () => {
    for (const [name, specs] of Object.entries(MENUS)) for (const s of specs) if (s !== "-") expect(getCommandDef(s.id), `${name}: ${s.id}`).toBeTruthy();
  });

  it("viewer tab lists viewer commands only", () => {
    const ids = viewerCommandIds();
    for (const id of ids) {
      const d = getCommandDef(id);
      expect(d, id).toBeTruthy();
      expect(d!.editOnly, `${id} is an editing command`).toBeFalsy();
      expect(d!.viewer, `${id} lacks viewer: true`).toBe(true);
      expect(EDIT_ONLY.test(id), id).toBe(false);
    }
    // ... and every viewer command is listed; viewer-only commands are never in the ribbon
    for (const d of COMMAND_DEFS.filter((x) => x.viewer)) expect(ids, d.id).toContain(d.id);
    for (const d of COMMAND_DEFS.filter((x) => x.viewerOnly)) expect(layoutCommandIds(), d.id).not.toContain(d.id);
    expect(VIEWER_PANELS.every((p) => p.ids.length > 0)).toBe(true);
  });

  it("every command has a help page", () => {
    const pages = new Set(HELP_PAGES.map((p) => p.id));
    expect(COMMAND_DEFS.filter((d) => !pages.has(d.help ?? d.id)).map((d) => d.id)).toEqual([]);
  });

  it("no duplicate shortcuts within an environment", () => {
    const inEnv = (d: CommandDef, env: CommandEnv | "viewer") =>
      env === "viewer" ? !!d.viewer : !d.viewerOnly && (d.envs === "all" || d.envs.includes(env));
    for (const env of [...ENVS, "viewer"] as const) {
      const seen = new Map<string, CommandDef>();
      for (const d of COMMAND_DEFS) {
        if (!d.shortcut || !inEnv(d, env)) continue;
        const o = seen.get(d.shortcut);
        // the same action under two ids (sk-look = look) may share a key
        if (o && o.id !== d.sameAs && d.id !== o.sameAs) expect.fail(`${env}: ${d.shortcut} is used by ${o.id} and ${d.id}`);
        seen.set(d.shortcut, d);
      }
    }
  });

  it("generates the keyboard shortcut table", () => {
    const keys = (env: CommandEnv) => Object.fromEntries([...shortcutTable(env)].map(([k, d]) => [k, d.id]));
    expect(keys("part")).toEqual({
      S: "sketch", E: "extrude", R: "revolve", H: "hole", T: "thread", F: "fillet", Q: "pushpull", M: "measure",
      "Ctrl+Shift+K": "chamfer", "Ctrl+Shift+R": "rectPattern", "Ctrl+Shift+O": "circPattern", "Ctrl+Shift+M": "mirror",
    });
    expect(keys("sketch")).toEqual({ L: "sk-line", C: "sk-circle", A: "sk-arc", R: "sk-rect", G: "sk-polygon", P: "sk-point", X: "sk-trim", D: "sk-dimension" });
    expect(keys("assembly")).toEqual({ P: "asm-place", V: "asm-move", G: "asm-rotate", C: "asm-constrain" });
    const ev = (key: string, ctrl = false, shift = false) => ({ key, ctrlKey: ctrl, metaKey: false, shiftKey: shift });
    expect(shortcutCommand("part", ev("e"))?.id).toBe("extrude");
    expect(shortcutCommand("part", ev("E", false, true))?.id).toBe("extrude");
    expect(shortcutCommand("part", ev("K", true, true))?.id).toBe("chamfer");
    expect(shortcutCommand("part", ev("k", true))).toBeUndefined();
    expect(shortcutCommand("part", ev("Enter"))).toBeUndefined();
  });
});
