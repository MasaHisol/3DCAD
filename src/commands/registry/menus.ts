// Right-click marking menus, as command ids (labels / icons / actions come from the definitions).
import type { App } from "../../app";
import type { MenuItem } from "../../ui/dom";
import type { MenuRef } from "./types";

/** A menu entry: a command (with overrides and state-dependent fields) or a separator. */
export type MenuSpec = (MenuRef & { dyn?: (app: App) => Partial<MenuItem> }) | "-";

/** Part environment (3D モデル): ring (the 5th slot is "repeat last command" when there is one). */
export const MODEL_MARKING_RING: MenuSpec[] = [{ id: "sketch" }, { id: "extrude" }, { id: "hole" }, { id: "fillet" }, { id: "measure" }, { id: "chamfer" }, { id: "revolve" }, { id: "home" }];
export const MODEL_MARKING_LIST: MenuSpec[] = [
  { id: "fit", shortcut: "Home" },
  { id: "look", shortcut: "PageUp", dyn: (app) => ({ disabled: !app.vp.selection.length }) },
  "-",
  { id: "shell" },
  { id: "workplane", label: "作業平面" },
  { id: "measure", shortcut: "M" },
  { id: "iprops" },
  { id: "params" },
  "-",
];

/** Sketch environment. */
export const SKETCH_MARKING_RING: MenuSpec[] = [
  { id: "sk-line" },
  { id: "sk-circle" },
  { id: "sk-rect" },
  { id: "sk-dimension" },
  { id: "sk-finish" },
  { id: "sk-trim" },
  { id: "sk-arc" },
  { id: "sk-coincident", label: "一致拘束" },
];
export const SKETCH_MARKING_LIST: MenuSpec[] = [
  { id: "sk-look", shortcut: "PageUp" },
  { id: "sk-slice", shortcut: "F7", dyn: (app) => ({ checked: app.sliceGraphics }) },
  "-",
  { id: "sk-construction" },
  { id: "sk-delete", shortcut: "Delete", dyn: (app) => ({ disabled: !app.sketchEditor?.selected.size }) },
  { id: "sk-glyphs", label: "拘束を表示/非表示", shortcut: "F8" },
];

export const MENUS: Record<string, MenuSpec[]> = {
  "model-ring": MODEL_MARKING_RING,
  "model-list": MODEL_MARKING_LIST,
  "sketch-ring": SKETCH_MARKING_RING,
  "sketch-list": SKETCH_MARKING_LIST,
};
