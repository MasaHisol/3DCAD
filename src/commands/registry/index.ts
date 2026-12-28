// Stage 2.5 R2: the command-definition registry. Every command is declared once (see the
// definition files next to this one) and the ribbon, marking menus, viewer tab, command search,
// shortcut table and help coverage are generated from it.
import type { App } from "../../app";
import { recordEntries, undoHintViolation } from "../../core/history";
import type { MarkingItem, MenuItem } from "../../ui/dom";
import type { RibbonButton, RibbonItem, RibbonTab } from "../../ui/ribbon";
import { ASSEMBLY_COMMANDS, ASSEMBLY_TAB } from "./assembly";
import { COMPARE_COMMANDS } from "./compare";
import { HTMLVIEWER_COMMANDS } from "./htmlviewer";
import { DRAWING_COMMANDS, DRAWING_TAB } from "./drawing";
import { DRAWING2D_COMMANDS } from "./drawing2d";
import type { MenuSpec } from "./menus";
import { PART_COMMANDS, PART_TABS, PART_TABS_2 } from "./part";
import { MARKUP_COMMANDS } from "./markup";
import { MANUFACTURING_COMMANDS } from "./manufacturing";
import { PARAMETRIC_COMMANDS } from "./parametric";
import { SKETCH_COMMANDS, SKETCH_TAB } from "./sketch";
import type { CommandDef, CommandEnv, LayoutRef, LayoutTab } from "./types";
import { SEARCH_COMMANDS, VIEW_COMMANDS, VIEW_TAB } from "./view";
import { VIEWER_UX_COMMANDS } from "./viewerUx";
import { effectiveKey, type KeyOverrides } from "../../usability/keymap";
import { applyRibbonCustom, emptyRibbonCustom, MY_TAB_ID, type RibbonCustom } from "../../usability/ribbonCustom";

export type { CommandDef, CommandEnv, LayoutTab, UndoHint } from "./types";

/** Every command definition. */
export const COMMAND_DEFS: readonly CommandDef[] = [...ASSEMBLY_COMMANDS, ...PART_COMMANDS, ...SKETCH_COMMANDS, ...VIEW_COMMANDS, ...VIEWER_UX_COMMANDS, ...COMPARE_COMMANDS, ...DRAWING_COMMANDS, ...DRAWING2D_COMMANDS, ...SEARCH_COMMANDS, ...MARKUP_COMMANDS, ...HTMLVIEWER_COMMANDS, ...PARAMETRIC_COMMANDS, ...MANUFACTURING_COMMANDS];

/** The ribbon layout (tab order) as command ids. */
export const RIBBON_LAYOUT: readonly LayoutTab[] = [ASSEMBLY_TAB, ...PART_TABS, SKETCH_TAB, ...PART_TABS_2, VIEW_TAB, DRAWING_TAB];

const byId = new Map(COMMAND_DEFS.map((d) => [d.id, d]));

// 段階 8: user shortcuts / ribbon customisation and command-run listeners (src/usability)
let keyOverrides: KeyOverrides = {};
let ribbonCustom: RibbonCustom = emptyRibbonCustom();
const runHooks: ((d: CommandDef) => void)[] = [];
export const setKeyOverrides = (o: KeyOverrides) => void (keyOverrides = o);
export const setRibbonCustom = (c: RibbonCustom) => void (ribbonCustom = c);
/** The command's shortcut with the user's rebinding applied. */
export const shortcutOf = (d: CommandDef) => effectiveKey(d, keyOverrides);
/** Called before every command run (ribbon, menus, search, keys). */
export const onCommandRun = (f: (d: CommandDef) => void) => void runHooks.push(f);

export function getCommandDef(id: string): CommandDef | undefined {
  return byId.get(id);
}

/**
 * Runs a command. In development builds the steps it records are checked against its `undo`
 * hint (one transaction per command, view commands never dirty the file).
 */
export function runCommand(app: App, d: CommandDef): void {
  for (const f of runHooks) f(d);
  if (!import.meta.env?.DEV) return d.run(app);
  const bad = undoHintViolation(d.undo, recordEntries(() => d.run(app)));
  if (bad) console.warn(`[undo] command ${d.id}: ${bad}`);
}

function must(id: string): CommandDef {
  const d = byId.get(id);
  if (!d) throw new Error(`unknown command: ${id}`);
  return d;
}

/** The app is in the environment (sketch: sketch mode on top of a part). */
export function inEnv(app: App, env: CommandEnv): boolean {
  return env === "sketch" ? app.mode === "sketch" : app.env === env;
}

/** The command belongs to the current environment (not counting `enabled`). */
export function inCommandEnv(app: App, def: CommandDef, envs: CommandDef["envs"] = def.envs): boolean {
  return envs === "all" || envs.some((e) => inEnv(app, e));
}

/** Ribbon button of a layout placement. */
export function ribbonButton(app: App, ref: LayoutRef, small = false): RibbonButton {
  const o = typeof ref === "string" ? { id: ref } : ref;
  const d = must(o.id);
  const active = "active" in o ? o.active : d.active;
  const enabled = d.enabled;
  return {
    id: d.id,
    label: o.label ?? d.label,
    icon: o.icon ?? d.icon,
    shortcut: "shortcut" in o && !(d.id in keyOverrides) ? o.shortcut : shortcutOf(d),
    tip: "tip" in o ? o.tip : d.tip,
    size: small ? "small" : (d.size ?? "large"),
    action: () => runCommand(app, d),
    enabled: enabled ? () => enabled(app) : undefined,
    active: active ? () => active(app) : undefined,
  };
}

/** The ribbon tabs, generated from RIBBON_LAYOUT. */
export function buildRibbonTabs(app: App): RibbonTab[] {
  return applyRibbonCustom(RIBBON_LAYOUT, ribbonCustom).map((t) => {
    const env = t.env;
    const mine = t.id === MY_TAB_ID;
    return {
      id: t.id,
      label: t.label,
      contextual: t.contextual,
      visible: env ? () => inEnv(app, env) : undefined,
      panels: t.panels.map((p) => ({
        title: p.title,
        items: p.items.map((it): RibbonItem => (typeof it === "object" && "stack" in it ? { stack: it.stack.map((r) => ribbonButton(app, r, true)) } : mine ? anyEnvButton(app, it) : ribbonButton(app, it))),
      })),
    };
  });
}

/** A button of the user tab: disabled outside the command's environments. */
function anyEnvButton(app: App, ref: LayoutRef): RibbonButton {
  const b = ribbonButton(app, ref);
  const d = must(typeof ref === "string" ? ref : ref.id);
  const en = b.enabled;
  return { ...b, enabled: () => inCommandEnv(app, d) && (!en || en()) };
}

/** Every command id placed in the ribbon layout. */
export function layoutCommandIds(): string[] {
  const ids: string[] = [];
  for (const t of RIBBON_LAYOUT)
    for (const p of t.panels)
      for (const it of p.items) for (const r of typeof it === "object" && "stack" in it ? it.stack : [it]) ids.push(typeof r === "string" ? r : r.id);
  return ids;
}

/** Menu items generated from command ids (MenuSpec: overrides, state-dependent fields, "-" separators). */
export function commandMenu(app: App, specs: readonly MenuSpec[]): MenuItem[] {
  return specs.map((s): MenuItem => {
    if (s === "-") return { separator: true, label: "" };
    const { id, dyn, ...over } = s;
    const d = must(id);
    return { label: d.label, icon: d.icon, action: () => runCommand(app, d), ...over, ...dyn?.(app) };
  });
}

/** Marking menu ring items (label, icon, action) generated from command ids. */
export function commandRing(app: App, specs: readonly MenuSpec[]): MarkingItem[] {
  return commandMenu(app, specs).map((m) => ({ label: m.label, icon: m.icon ?? "", action: m.action ?? (() => {}) }));
}

/** Keyboard shortcut → command, for the commands of one environment (letters and Ctrl+Shift+letter). */
export function shortcutTable(env: CommandEnv): Map<string, CommandDef> {
  const out = new Map<string, CommandDef>();
  for (const d of COMMAND_DEFS) {
    const k = shortcutOf(d);
    if (k && d.envs !== "all" && d.envs.includes(env) && /^(Ctrl\+Shift\+)?[A-Z]$/.test(k)) out.set(k, d);
  }
  return out;
}

/** The command bound to a key event in an environment (letters / Ctrl+Shift+letter only). */
export function shortcutCommand(env: CommandEnv, e: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): CommandDef | undefined {
  if (e.key.length !== 1) return undefined;
  const k = e.key.toUpperCase();
  const ctrl = e.ctrlKey || e.metaKey;
  return shortcutTable(env).get(ctrl && e.shiftKey ? `Ctrl+Shift+${k}` : ctrl ? "" : k);
}

/** Runs a command from the keyboard. */
export function runKey(app: App, d: CommandDef) {
  for (const f of runHooks) f(d);
  (d.runKey ?? d.run)(app);
}

/** Non-ribbon commands of the command search, in their order. */
export function searchOnlyCommands(): CommandDef[] {
  return COMMAND_DEFS.filter((d) => d.ribbon === false);
}
