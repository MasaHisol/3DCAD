import { closeMenus, h, modal, toast } from "../ui/dom";
import type { SketchTool } from "../viewer/sketchEditor";
import { NAV_PRESETS, type NavPreset } from "../viewer/viewport";
import { openCommandSearch } from "../ui/commandSearch";
import { viewerAllowsKey } from "../ui/viewerMode";
import { hoveredCommand, openHelp } from "../help";
import type { App } from "../app";

// Settings (persisted preferences) and keyboard shortcuts.

export function loadSettings(app: App) {
  try {
    const s = JSON.parse(localStorage.getItem("3dcad.settings") ?? "{}") as { nav?: NavPreset; invertWheel?: boolean };
    if (s.nav && NAV_PRESETS.some((p) => p.id === s.nav)) app.vp.navPreset = s.nav;
    app.vp.invertWheel = !!s.invertWheel;
  } catch {
    /* defaults */
  }
}

export function saveSettings(app: App) {
  try {
    localStorage.setItem("3dcad.settings", JSON.stringify({ nav: app.vp.navPreset, invertWheel: app.vp.invertWheel }));
  } catch {
    /* ignore */
  }
}

export function openSettings(app: App) {
  const sel = h("select", { class: "field-input" });
  for (const p of NAV_PRESETS) sel.appendChild(h("option", { value: p.id, selected: p.id === app.vp.navPreset }, p.label));
  const help = h("p", { class: "muted" });
  const upd = () => (help.textContent = NAV_PRESETS.find((p) => p.id === sel.value)!.help + "。ホイール: ズーム、Alt+左ドラッグ: オービット (共通)");
  sel.addEventListener("change", upd);
  upd();
  const wheel = h("input", { type: "checkbox", checked: app.vp.invertWheel });
  const body = h(
    "div",
    { class: "settings" },
    h("h3", {}, "マウス操作"),
    h("label", { class: "field" }, h("span", { class: "field-label" }, "操作プリセット"), h("span", { class: "field-ctl" }, sel)),
    help,
    h("label", { class: "field check" }, wheel, h("span", {}, "ホイールのズーム方向を反転")),
    h("p", { class: "muted" }, "普段お使いの CAD に合わせて選ぶと、同じ感覚で画面を操作できます。"),
  );
  modal({
    title: "オプション",
    icon: "settings",
    width: 520,
    body,
    buttons: [
      {
        label: "OK",
        primary: true,
        onClick: () => {
          app.vp.navPreset = sel.value as NavPreset;
          app.vp.invertWheel = wheel.checked;
          app.saveSettings();
          toast(`マウス操作: ${NAV_PRESETS.find((p) => p.id === sel.value)!.label} 方式`, "ok", 2000);
        },
      },
      { label: "キャンセル" },
    ],
  });
}

export function installKeys(app: App) {
  window.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
    if (document.querySelector(".modal-back")) return;
    const k = e.key;
    // F1 / ?: help on the command under the mouse, the running command, or the index
    if (k === "F1" || (k === "?" && !e.ctrlKey && !e.metaKey && !app.sketchEditor)) {
      e.preventDefault();
      if (document.querySelector(".help-back")) return;
      return void openHelp(app, hoveredCommand() ?? app.command?.id ?? (app.viewer.active ? "help:viewer" : null));
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && k.toLowerCase() === "v") return void (e.preventDefault(), app.viewer.toggle());
    if (app.viewer.active && !viewerAllowsKey(e)) return;
    if (app.viewer.active && (e.ctrlKey || e.metaKey) && k.toLowerCase() === "p") return void (e.preventDefault(), app.viewer.print());
    if (app.viewer.active && (e.ctrlKey || e.metaKey) && k.toLowerCase() === "o") return void (e.preventDefault(), app.viewer.pickAndOpen());
    // H / Shift+H / I (display), Esc ends an Alt+click
    if (!app.sketchEditor && app.viewCtx.key(e)) return void e.preventDefault();
    const ctrl = e.ctrlKey || e.metaKey;
    const kl = k.toLowerCase();
    // Ctrl+Shift combinations first (Inventor defaults)
    if (ctrl && e.shiftKey) {
      const shiftCmds: Record<string, string> = { k: "chamfer", m: "mirror", r: "rectPattern", o: "circPattern" };
      if (shiftCmds[kl]) return void (e.preventDefault(), app.commands.run(shiftCmds[kl]));
      if (kl === "z") return void (e.preventDefault(), app.redo());
      if (kl === "s") return void (e.preventDefault(), app.save(true));
    }
    if (ctrl && kl === "k") return void (e.preventDefault(), openCommandSearch(app));
    if (ctrl && kl === "z") return void (e.preventDefault(), app.undo());
    if (ctrl && kl === "y") return void (e.preventDefault(), app.redo());
    if (ctrl && kl === "s") return void (e.preventDefault(), app.save());
    if (ctrl && kl === "o") return void (e.preventDefault(), app.openFile());
    if (ctrl && kl === "n") return void (e.preventDefault(), app.newDocument());
    if (ctrl && k === "Enter" && app.mode === "sketch") return void app.exitSketch(true);
    if (k === "F6") return void (e.preventDefault(), app.homeView());
    if (k === "Home") return void (e.preventDefault(), app.vp.fitAll());
    if (k === "PageUp") return void (e.preventDefault(), app.lookAtSelection());
    if (k === "F7") return void (e.preventDefault(), app.toggleSlice());
    if (k === "F8" || k === "F9") return void (e.preventDefault(), app.toggleConstraintGlyphs());
    if (k === "F2" && app.browserSelection.size === 1 && app.mode === "model") return void (e.preventDefault(), app.browser.startRename([...app.browserSelection][0]));
    if (["F2", "F3", "F4"].includes(k)) return void e.preventDefault();
    if (app.env === "drawing") {
      if (k === "Escape") closeMenus();
      if (app.drawing.key(e)) e.preventDefault();
      return;
    }
    if (app.env === "assembly") {
      if (k === "Escape") {
        closeMenus();
        if (app.vp.navMode !== "none") return void app.navSetMode(app.vp.navMode as "pan");
        if (app.asm.command) return void app.cancelAsmCommand();
        return void app.asm.select([]);
      }
      if (k === "Enter" && app.asm.command) return void (e.preventDefault(), app.asm.command.ok());
      if (k === "Delete" || k === "Backspace") return void app.asm.deleteSelection();
      if (ctrl || e.altKey) return;
      const r = app.vp.el.getBoundingClientRect();
      const amap: Record<string, () => void> = {
        p: () => app.asm.placeMenu(r.left + r.width / 2 - 100, r.top + r.height / 2 - 60),
        c: () => app.asm.startConstraint(),
        v: () => app.asm.setDragMode("move"),
        g: () => app.asm.setDragMode("rotate"),
      };
      amap[kl]?.();
      return;
    }
    if (k === "Escape") {
      closeMenus();
      if (app.vp.navMode !== "none") return void app.navSetMode(app.vp.navMode as "pan");
      if (app.command) {
        if (app.command.onEscape?.()) return;
        return void app.finishCommand(app.command, false);
      }
      if (app.sketchEditor) return void app.sketchEditor.escape();
      app.vp.setSelection([]);
      app.browserSelection.clear();
      app.browser.render();
      return;
    }
    if (k === "Delete" || k === "Backspace") {
      if (app.sketchEditor) return void app.sketchEditor.deleteSelection();
      if (app.browserSelection.size) return void app.deleteFeatures([...app.browserSelection]);
      return;
    }
    if (ctrl || e.altKey) return;
    if (app.sketchEditor) {
      if (app.sketchEditor.captureKey(e)) return;
      const map: Record<string, SketchTool> = { l: "line", c: "circle", a: "arc", r: "rect", d: "dimension", p: "point", x: "trim", g: "polygon" };
      const tool = map[k.toLowerCase()];
      if (tool && !(document.activeElement as HTMLElement)?.closest?.(".sk-hud")) return void app.sketchTool_(tool);
      if (k.toLowerCase() === "s" && !e.shiftKey) return void app.exitSketch(true);
      return;
    }
    const map: Record<string, string> = { s: "sketch", e: "extrude", r: "revolve", h: "hole", f: "fillet", m: "measure", q: "pushpull", t: "thread" };
    const cmd = map[k.toLowerCase()];
    if (cmd && !app.command) app.commands.run(cmd);
    if (k === "Enter" && app.command) {
      e.preventDefault();
      app.finishCommand(app.command, true);
    }
  });
}
