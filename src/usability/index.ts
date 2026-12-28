// 段階 8 操作性: command suggestions and customisation, installed on the app (small hooks elsewhere:
// registry run listeners / shortcut overrides / ribbon layout, settings keys, command search).
import type { App } from "../app";
import { buildRibbonTabs, onCommandRun, RIBBON_LAYOUT, setKeyOverrides, setRibbonCustom } from "../commands/registry";
import { MY_TAB_ID } from "./ribbonCustom";
import { exportPrefs, importPrefs, loadPrefs, readUsage, storePrefs, writeUsage, type UserPrefs } from "./prefs";
import { emptyStats, parseStats, recordRun, type UsageStats } from "./suggest";
import { SuggestBar } from "./suggestBar";

export interface Usability {
  bar: SuggestBar | null;
  stats: UsageStats;
  prefs: UserPrefs;
}

/** Module state (one app per page). Exposed as window.cadUsability for the e2e scripts. */
export const usability: Usability = { bar: null, stats: emptyStats(), prefs: loadPrefs() };

/** Applies the parts of the preferences that are not the viewport's (call before the ribbon exists too). */
function applyCommandPrefs(p: UserPrefs) {
  setKeyOverrides(p.keys);
  setRibbonCustom(p.ribbon);
}

/** Loads the stored preferences into the app (startup). */
export function loadUserPrefs(app: App) {
  const p = (usability.prefs = loadPrefs());
  app.vp.navPreset = p.nav;
  app.vp.invertWheel = p.invertWheel;
  applyCommandPrefs(p);
}

/** Rebuilds the ribbon tabs from the layout and the customisation (keeps added tabs such as the viewer tab). */
export function rebuildRibbon(app: App) {
  if (!app.ribbon) return;
  const ids = new Set([...RIBBON_LAYOUT.map((t) => t.id), MY_TAB_ID]);
  const fresh = buildRibbonTabs(app);
  const out: typeof fresh = [];
  let placed = false;
  for (const t of app.ribbon.tabs) {
    if (!ids.has(t.id)) out.push(t);
    else if (!placed) out.push(...fresh), (placed = true);
  }
  if (!placed) out.push(...fresh);
  app.ribbon.tabs.splice(0, app.ribbon.tabs.length, ...out);
  app.ribbon.render();
}

/** Stores and applies new preferences. */
export function setPrefs(app: App, p: UserPrefs) {
  usability.prefs = p;
  storePrefs(p);
  app.vp.navPreset = p.nav;
  app.vp.invertWheel = p.invertWheel;
  applyCommandPrefs(p);
  rebuildRibbon(app);
  if (usability.bar) {
    usability.bar.enabled = p.suggest;
    usability.bar.update();
  }
}

export const exportSettings = () => exportPrefs(usability.prefs);
export function importSettings(app: App, text: string) {
  setPrefs(app, importPrefs(text));
}

export function clearUsage() {
  usability.stats = emptyStats();
  writeUsage(usability.stats);
  usability.bar?.update();
}

/** Usage numbers per command for the command search ranking (suggestions ranked once). */
export function searchBoosts(): (id: string) => { usage: number; suggested: number } {
  const sug = new Map((usability.bar?.rank(8) ?? []).map((s) => [s.id, s.score]));
  return (id) => ({ usage: usability.stats.counts[id] ?? 0, suggested: sug.get(id) ?? 0 });
}

/** Installs the suggestion bar and the usage recorder (after the ribbon is built). */
export function installUsability(app: App) {
  usability.stats = parseStats(readUsage());
  let saveT = 0;
  onCommandRun((d) => {
    recordRun(usability.stats, d.id);
    clearTimeout(saveT);
    saveT = window.setTimeout(() => writeUsage(usability.stats), 300);
    setTimeout(() => usability.bar?.schedule(), 0);
  });
  const bar = (usability.bar = new SuggestBar(app, app.vp.el, () => usability.stats));
  bar.enabled = usability.prefs.suggest;
  const refresh = app.ribbon.onRefresh;
  app.ribbon.onRefresh = () => (refresh?.(), bar.schedule());
  const sel = app.vp.onSelectionChange;
  app.vp.onSelectionChange = () => (sel?.(), bar.schedule());
  bar.schedule();
  (window as unknown as { cadUsability: unknown }).cadUsability = { state: usability, exportSettings, importSettings: (t: string) => importSettings(app, t), clearUsage };
}
