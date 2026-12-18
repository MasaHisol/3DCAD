// 段階 3 閲覧 UX: installs the viewer tools once (keyboard, hover card, snap hint, start screen)
// and exposes the command entry points used by src/commands/registry/viewerUx.ts.
import type { App } from "../../app";
import { copyImage, fitSelection, openCheatSheet, presenting, standardView, togglePresentation, toggleViewBar, viewBarShown } from "./tools";
import { pointMeasureActive, installSnapHint, togglePointMeasure } from "./snapUi";
import { toggleWalk, walking, walkState } from "./walkMode";
import { hideHoverCard, installHoverCard } from "./hoverCard";
import { focusSearch, searchComponents } from "./search";
import { hideStartScreen, listRecent, rememberFile, showStartScreen, startScreenShown } from "./recent";
import { toast } from "../dom";
import { getCommandDef, runCommand } from "../../commands/registry";

export const uxOptions = { hoverCard: true, snap: true };

let installed = false;
export function installViewerUx(app: App) {
  if (installed) return;
  installed = true;
  const on = () => app.viewer.active;
  installHoverCard(app, () => on() && uxOptions.hoverCard && !walking());
  installSnapHint(app, () => uxOptions.snap);
  window.addEventListener("keydown", (e) => {
    if (!on() || e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    if (t?.closest?.("input,textarea,select,[contenteditable]") || document.querySelector(".modal-back")) return;
    const k = e.key, kl = k.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
    const run = (id: string) => {
      e.preventDefault();
      const d = getCommandDef(id);
      if (d) runCommand(app, d);
    };
    if (k === "Escape" && presenting()) return void (e.preventDefault(), togglePresentation(app, false));
    if (document.querySelector(".vw-keys-back")) return void (k === "Escape" && document.querySelector(".vw-keys-back")?.remove());
    if (k === "F5") return run("vw-present");
    if (ctrl && e.shiftKey && kl === "c") return run("vw-copy");
    if (ctrl && !e.shiftKey && kl === "f") return run("vw-search");
    if (ctrl || e.altKey || walking()) return;
    if (/^[1-7]$/.test(k)) return void (e.preventDefault(), standardView(app, k));
    if (kl === "f") return run("vw-fit-sel");
    if (kl === "g") return run("vw-walk");
    if (kl === "k") return run("vw-keys");
    if (kl === "d") return run("vw-measure-pt");
  });
  // the start screen goes away as soon as something is displayed
  setInterval(() => {
    if (startScreenShown() && (app.vp.bodies.length + app.vp.refModels.length !== shownWith || !on())) hideStartScreen();
  }, 400);
}

let shownWith = 0;
/** Start screen with the recent files (hidden again once the displayed model changes). */
export function showStart(app: App) {
  installViewerUx(app);
  shownWith = app.vp.bodies.length + app.vp.refModels.length;
  return showStartScreen(app);
}

/** Viewer mode entered: start screen when nothing is open. */
export function onViewerEnter(app: App) {
  installViewerUx(app);
  if (!app.vp.bodies.length && !app.vp.refModels.length) void showStart(app);
}

/** A file was opened for viewing (recent list + thumbnail). */
export function onViewerOpened(app: App, f: File, embeddedThumb?: string) {
  hideStartScreen();
  void rememberFile(app, f, embeddedThumb);
}

export function onViewerExit(app: App) {
  hideStartScreen();
  hideHoverCard();
  if (walking()) toggleWalk(app);
  if (pointMeasureActive()) togglePointMeasure(app);
  if (presenting()) togglePresentation(app, false);
  toggleViewBar(app, false);
}

export function toggleOption(name: keyof typeof uxOptions) {
  uxOptions[name] = !uxOptions[name];
  toast(`${name === "snap" ? "測定スナップ" : "プロパティ ツールチップ"}: ${uxOptions[name] ? "オン" : "オフ"}`, "info", 1500);
  if (!uxOptions.hoverCard) hideHoverCard();
}

export {
  copyImage,
  fitSelection,
  focusSearch,
  listRecent,
  openCheatSheet,
  presenting,
  searchComponents,
  showStartScreen,
  startScreenShown,
  togglePointMeasure,
  pointMeasureActive,
  togglePresentation,
  toggleViewBar,
  toggleWalk,
  viewBarShown,
  walking,
  walkState,
};
