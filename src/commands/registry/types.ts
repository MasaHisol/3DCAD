// Stage 2.5 R2: one definition per command. Ribbon buttons, marking menus, the viewer tab,
// the command search, keyboard shortcuts and the help coverage test are generated from these.
import type { App } from "../../app";
import type { MenuItem } from "../../ui/dom";

/**
 * Where a command can run. "part" / "assembly" / "drawing" follow `app.env`, "sketch" follows
 * `app.mode === "sketch"` (on top of the part environment). "all": every environment.
 */
export type CommandEnv = "part" | "sketch" | "assembly" | "drawing";

/** How the command records its effect for undo (checked in development builds by runCommand, core/history.ts undoHintViolation). */
export type UndoHint =
  /** an interactive command that commits one document edit on OK (feature / annotation commands) */
  | "command"
  /** changes the document directly with one undo step */
  | "document"
  /** changes only the display (view undo stack or none) */
  | "view"
  /** nothing to undo (dialogs, export, navigation) */
  | "none";

export interface CommandDef {
  /** Unique id (`data-cmd` of the ribbon button, help page id). Never rename: e2e scripts use it. */
  id: string;
  label: string;
  icon: string;
  tip?: string;
  /** Shortcut shown on the button; letters / Ctrl+Shift keys are also bound by the shortcut table. */
  shortcut?: string;
  envs: readonly CommandEnv[] | "all";
  /** Button size where no ribbon layout places it (viewer-only buttons; stacks make ribbon buttons small). */
  size?: "large" | "small";
  /** May be shown in the viewer (read-only) mode (listed in VIEWER_PANELS). */
  viewer?: boolean;
  /** Shown only in the viewer mode (vw-*). */
  viewerOnly?: boolean;
  /** Environments in which the viewer tab enables it (default: envs). */
  viewerEnvs?: readonly CommandEnv[];
  /** Changes the model: never offered in the viewer mode. */
  editOnly?: boolean;
  /** Needs a selection before running (informational: the command checks itself). */
  needsSelection?: boolean;
  undo: UndoHint;
  /** Help page id (default: the command id). */
  help?: string;
  /** Extra words for search (English names etc.). */
  keywords?: string[];
  /** Same command as another id (e.g. sk-look = look): may share its shortcut. */
  sameAs?: string;
  /** Not a ribbon button (search-only commands such as file / edit operations). */
  ribbon?: false;
  /** Group shown in the command search for non-ribbon commands. */
  where?: string;
  /** Label that depends on the state (command search). */
  dynamicLabel?: (app: App) => string;
  run: (app: App) => void;
  /** Keyboard variant of run (e.g. a menu at the viewport centre instead of under the button). */
  runKey?: (app: App) => void;
  enabled?: (app: App) => boolean;
  active?: (app: App) => boolean;
}

/** Per-placement overrides (the same command shown with another tooltip / icon in another tab). */
export interface PlacementOverride {
  id: string;
  label?: string;
  icon?: string;
  tip?: string;
  shortcut?: string;
  /** null: no active state in this placement */
  active?: ((app: App) => boolean) | null;
}

export type LayoutRef = string | PlacementOverride;
export type LayoutItem = LayoutRef | { stack: LayoutRef[] };

export interface LayoutPanel {
  title: string;
  items: LayoutItem[];
}

/** A ribbon tab: its place, title and the ordered command ids of its panels. */
export interface LayoutTab {
  id: string;
  label: string;
  contextual?: boolean;
  /** Tab shown in this environment (omitted: always). */
  env?: CommandEnv;
  panels: LayoutPanel[];
}

/** A marking / context menu entry generated from a command (extra fields override). */
export type MenuRef = { id: string } & Partial<MenuItem>;

/** Marks a command as allowed in the viewer (read-only) mode (it must then be listed in VIEWER_PANELS). */
export const withViewer = (d: CommandDef): CommandDef => ({ ...d, viewer: true });
