// Mouse navigation presets: which button / modifier orbits, pans or zooms (pure, unit-tested).
export type NavPreset = "inventor" | "fusion" | "solidworks" | "creo" | "onshape" | "catia";
export type NavMode = "orbit" | "pan" | "zoom";

export const NAV_PRESETS: { id: NavPreset; label: string; help: string; invertWheel: boolean }[] = [
  { id: "inventor", label: "Inventor", help: "中ボタン: 画面移動 / Shift+中ボタン: オービット", invertWheel: false },
  { id: "fusion", label: "Fusion 360", help: "中ボタン: 画面移動 / Shift+中ボタン: オービット", invertWheel: false },
  { id: "solidworks", label: "SOLIDWORKS", help: "中ボタン: 回転 / Ctrl+中ボタン: 画面移動 / Shift+中ボタン: ズーム", invertWheel: true },
  { id: "creo", label: "Creo", help: "中ボタン: 回転 / Shift+中ボタン: 画面移動 / Ctrl+中ボタン: ズーム", invertWheel: false },
  { id: "onshape", label: "Onshape", help: "右ドラッグ: 回転 / 中ボタン・Ctrl+右ドラッグ: 画面移動", invertWheel: false },
  { id: "catia", label: "CATIA", help: "中ボタン: 画面移動 / 中ボタン+左 (右) ボタン・Shift+中ボタン: 回転 / Ctrl+中ボタン: ズーム", invertWheel: true },
];

/** Navigation mode of a pointer press for the preset (null: not a navigation press). `buttons`: PointerEvent.buttons. */
export function navModeFor(p: NavPreset, e: { button: number; buttons?: number; shiftKey: boolean; ctrlKey: boolean }): NavMode | null {
  if (e.button === 1) {
    if (p === "solidworks") return e.ctrlKey ? "pan" : e.shiftKey ? "zoom" : "orbit";
    if (p === "creo") return e.shiftKey ? "pan" : e.ctrlKey ? "zoom" : "orbit";
    if (p === "catia") return e.ctrlKey ? "zoom" : e.shiftKey || ((e.buttons ?? 0) & 3) !== 0 ? "orbit" : "pan";
    return e.shiftKey ? "orbit" : "pan"; // Inventor / Fusion 360 / Onshape
  }
  // CATIA: holding the middle button and pressing left / right rotates
  if (p === "catia" && (e.button === 0 || e.button === 2) && ((e.buttons ?? 0) & 4) !== 0) return "orbit";
  if (e.button === 2 && p === "onshape") return e.ctrlKey ? "pan" : "orbit";
  return null;
}
