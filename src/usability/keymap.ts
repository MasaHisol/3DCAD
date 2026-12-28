// 段階 8 カスタマイズ: keyboard shortcut rebinding (pure logic, no DOM).
// Command letters and Ctrl+Shift+letter are bindable (the shortcut table of the command registry);
// other keys (F-keys, Ctrl+Z ...) stay fixed.

export type KeyEnv = "part" | "sketch" | "assembly" | "drawing";

export interface KeyDef {
  id: string;
  shortcut?: string;
  envs: readonly KeyEnv[] | "all";
  sameAs?: string;
}

/** id → new shortcut ("" = unbound). */
export type KeyOverrides = Record<string, string>;

/** Keys the app uses itself (not available for commands), per environment. */
export const RESERVED_KEYS: Record<KeyEnv, readonly string[]> = {
  part: ["I", "Ctrl+Shift+Z", "Ctrl+Shift+S", "Ctrl+Shift+V"],
  sketch: ["S", "Ctrl+Shift+Z", "Ctrl+Shift+S", "Ctrl+Shift+V"],
  assembly: ["H", "I", "Ctrl+Shift+Z", "Ctrl+Shift+S", "Ctrl+Shift+V"],
  drawing: ["Ctrl+Shift+Z", "Ctrl+Shift+S", "Ctrl+Shift+V"],
};

const BINDABLE = /^(Ctrl\+Shift\+)?[A-Z]$/;

/** The shortcut can be bound (or "" to unbind). */
export function isBindable(s: string): boolean {
  return s === "" || BINDABLE.test(s);
}

/** Shortcut text of a key event when it is bindable (letters, Ctrl+Shift+letter), else null. */
export function shortcutOfEvent(e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): string | null {
  if (e.altKey) return null;
  const ctrl = e.ctrlKey || e.metaKey;
  let k = e.key.length === 1 ? e.key.toUpperCase() : "";
  if (!/^[A-Z]$/.test(k) && e.code && /^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
  if (!/^[A-Z]$/.test(k)) return null;
  if (ctrl && e.shiftKey) return `Ctrl+Shift+${k}`;
  if (ctrl || e.shiftKey) return null;
  return k;
}

/** The command's shortcut with the overrides applied. */
export function effectiveKey(d: KeyDef, o: KeyOverrides): string | undefined {
  if (Object.prototype.hasOwnProperty.call(o, d.id)) return o[d.id] || undefined;
  return d.shortcut;
}

/** Commands whose shortcut the user may change. */
export function rebindable(d: KeyDef): boolean {
  return d.envs !== "all" && d.envs.some((e) => e !== "drawing") && (!d.shortcut || BINDABLE.test(d.shortcut));
}

const sameCommand = (a: KeyDef, b: KeyDef) => a.id === b.id || a.sameAs === b.id || b.sameAs === a.id || (!!a.sameAs && a.sameAs === b.sameAs);

export interface Conflict {
  env: KeyEnv;
  key: string;
  ids: string[];
  /** The key is used by the app itself. */
  reserved?: boolean;
}

/** Shortcuts bound to more than one command in an environment, and commands bound to reserved keys. */
export function findConflicts(defs: readonly KeyDef[], o: KeyOverrides): Conflict[] {
  const out: Conflict[] = [];
  for (const env of ["part", "sketch", "assembly"] as const) {
    const byKey = new Map<string, KeyDef[]>();
    for (const d of defs) {
      if (d.envs === "all" || !d.envs.includes(env)) continue;
      const k = effectiveKey(d, o);
      if (!k || !BINDABLE.test(k)) continue;
      const list = byKey.get(k) ?? [];
      if (!list.some((x) => sameCommand(x, d))) list.push(d);
      byKey.set(k, list);
    }
    for (const [key, list] of byKey) {
      if (list.length > 1) out.push({ env, key, ids: list.map((d) => d.id) });
      if (RESERVED_KEYS[env].includes(key)) out.push({ env, key, ids: list.map((d) => d.id), reserved: true });
    }
  }
  return out;
}

/** Other commands that would share `key` with `id` (in any of its environments), or "reserved". */
export function conflictsFor(defs: readonly KeyDef[], o: KeyOverrides, id: string, key: string): string[] {
  if (!key) return [];
  const d = defs.find((x) => x.id === id);
  if (!d || d.envs === "all") return [];
  const envs = d.envs;
  const out = new Set<string>();
  for (const env of envs) if (RESERVED_KEYS[env].includes(key)) out.add("reserved");
  for (const x of defs) {
    if (sameCommand(x, d) || x.envs === "all" || !x.envs.some((e) => envs.includes(e))) continue;
    if (effectiveKey(x, o) === key) out.add(x.id);
  }
  return [...out];
}

/** Binds `key` to `id`; with `steal` the conflicting commands are unbound. Returns the new overrides. */
export function bind(defs: readonly KeyDef[], o: KeyOverrides, id: string, key: string, steal = false): KeyOverrides {
  if (!isBindable(key)) throw new Error(`bindable keys: letters or Ctrl+Shift+letter (${key})`);
  const next: KeyOverrides = { ...o };
  const d = defs.find((x) => x.id === id);
  if (d && (d.shortcut ?? "") === key) delete next[id];
  else next[id] = key;
  if (steal) for (const c of conflictsFor(defs, o, id, key)) if (c !== "reserved") next[c] = "";
  return next;
}

/** Removes the override of one command (or all with no id). */
export function resetKey(o: KeyOverrides, id?: string): KeyOverrides {
  if (!id) return {};
  const next = { ...o };
  delete next[id];
  return next;
}
