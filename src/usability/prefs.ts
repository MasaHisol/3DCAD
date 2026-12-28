// 段階 8 カスタマイズ: the user's preferences (shortcuts, ribbon, mouse, suggestions) in localStorage,
// JSON export / import and named presets. Pure helpers + small storage wrappers.
import type { KeyOverrides } from "./keymap";
import { isBindable } from "./keymap";
import { parseRibbonCustom, type RibbonCustom, emptyRibbonCustom } from "./ribbonCustom";
import { NAV_PRESETS, type NavPreset } from "../viewer/viewport/navPresets";

export interface UserPrefs {
  nav: NavPreset;
  invertWheel: boolean;
  keys: KeyOverrides;
  ribbon: RibbonCustom;
  /** The suggestion bar is shown. */
  suggest: boolean;
}

export const PREFS_KEY = "3dcad.settings";
export const PRESETS_KEY = "3dcad.presets";
export const USAGE_KEY = "3dcad.usage";
export const EXPORT_FORMAT = "3dcad-settings";

export const defaultPrefs = (): UserPrefs => ({ nav: "inventor", invertWheel: false, keys: {}, ribbon: emptyRibbonCustom(), suggest: true });

/** Checks a stored / imported object and fills in defaults. */
export function parsePrefs(v: unknown): UserPrefs {
  const p = defaultPrefs();
  if (!v || typeof v !== "object") return p;
  const o = v as Record<string, unknown>;
  if (typeof o.nav === "string" && NAV_PRESETS.some((x) => x.id === o.nav)) p.nav = o.nav as NavPreset;
  p.invertWheel = o.invertWheel === true;
  if (o.keys && typeof o.keys === "object") for (const [id, k] of Object.entries(o.keys)) if (typeof k === "string" && isBindable(k)) p.keys[id] = k;
  p.ribbon = parseRibbonCustom(o.ribbon);
  p.suggest = o.suggest !== false;
  return p;
}

/** Export file text (all settings). */
export function exportPrefs(p: UserPrefs): string {
  return JSON.stringify({ format: EXPORT_FORMAT, version: 1, settings: p }, null, 2);
}

/** Reads an export file; throws with a Japanese message when it is not one. */
export function importPrefs(text: string): UserPrefs {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error("JSON として読めません");
  }
  const r = o as { format?: unknown; settings?: unknown };
  if (!r || r.format !== EXPORT_FORMAT) throw new Error("3DCAD Studio の設定ファイルではありません");
  return parsePrefs(r.settings);
}

const read = (k: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(k) ?? "null");
  } catch {
    return null;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage full / disabled */
  }
};

export const loadPrefs = () => parsePrefs(read(PREFS_KEY));
export const storePrefs = (p: UserPrefs) => write(PREFS_KEY, p);

/** Named presets. */
export function loadPresets(): Record<string, UserPrefs> {
  const v = read(PRESETS_KEY);
  const out: Record<string, UserPrefs> = {};
  if (v && typeof v === "object") for (const [k, p] of Object.entries(v)) out[k] = parsePrefs(p);
  return out;
}
export const storePresets = (m: Record<string, UserPrefs>) => write(PRESETS_KEY, m);
export const readUsage = () => read(USAGE_KEY);
export const writeUsage = (v: unknown) => write(USAGE_KEY, v);
