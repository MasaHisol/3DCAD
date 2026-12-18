// Panel: floating (draggable, closable, remembers its position) or docked.
import { h, iconEl } from "../dom";
import { clampPos } from "./logic";

export interface PanelOptions {
  id: string;
  title: string;
  icon?: string;
  body: HTMLElement;
  host: HTMLElement;
  width?: number;
  right?: number;
  top?: number;
  /** "docked": static in its host (no drag, no position memory). */
  mode?: "floating" | "docked";
  closable?: boolean;
  onClose?: () => void;
}

export interface PanelHandle {
  el: HTMLElement;
  close: () => void;
}

const POS_KEY = (id: string) => `kit.panel.${id}`;
function loadPos(id: string): { left: number; top: number } | null {
  try {
    const s = localStorage.getItem(POS_KEY(id));
    const p = s ? (JSON.parse(s) as { left: number; top: number }) : null;
    return p && Number.isFinite(p.left) && Number.isFinite(p.top) ? p : null;
  } catch {
    return null;
  }
}
function savePos(id: string, p: { left: number; top: number }) {
  try {
    localStorage.setItem(POS_KEY(id), JSON.stringify(p));
  } catch {
    /* storage unavailable */
  }
}
/** Forget every remembered panel position (used by tests / "reset layout"). */
export function resetPanelPositions() {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith("kit.panel.")) localStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
}

export function panel(o: PanelOptions): PanelHandle {
  // only one panel per id: close the previous one
  document.getElementById(o.id)?.dispatchEvent(new Event("panel-close"));
  const floating = o.mode !== "docked";
  const titleId = `${o.id}-title`;
  const closeBtn = o.closable === false ? null : h("button", { class: "fp-close", title: "閉じる", "aria-label": "閉じる" }, "×");
  const head = h("div", { class: "fp-head" }, o.icon ? iconEl(o.icon) : null, h("span", { class: "fp-title", id: titleId }, o.title), closeBtn);
  const el = h(
    "div",
    {
      class: "float-panel" + (floating ? "" : " docked"),
      id: o.id,
      role: "dialog",
      "aria-labelledby": titleId,
      style: floating ? `width:${o.width ?? 420}px;right:${o.right ?? 12}px;top:${o.top ?? 12}px` : `width:${o.width ? `${o.width}px` : "auto"}`,
    },
    head,
    o.body,
  );
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.remove();
    o.onClose?.();
  };
  closeBtn?.addEventListener("click", close);
  el.addEventListener("panel-close", close);
  // Esc inside the panel closes it (focus stays usable in the 3D view otherwise)
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && o.closable !== false && !(e.target as HTMLElement).closest("input, select, textarea")) {
      e.stopPropagation();
      close();
    }
  });
  o.host.appendChild(el);
  if (!floating) return { el, close };
  const remembered = loadPos(o.id);
  if (remembered) {
    const hr = o.host.getBoundingClientRect();
    const p = clampPos(remembered, { w: el.offsetWidth, h: el.offsetHeight }, { w: hr.width, h: hr.height });
    Object.assign(el.style, { left: `${p.left}px`, top: `${p.top}px`, right: "auto" });
  }
  head.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const r = el.getBoundingClientRect(), pr = o.host.getBoundingClientRect();
    const dx = e.clientX - r.left, dy = e.clientY - r.top;
    const move = (ev: PointerEvent) => {
      el.style.left = `${Math.max(0, ev.clientX - pr.left - dx)}px`;
      el.style.top = `${Math.max(0, ev.clientY - pr.top - dy)}px`;
      el.style.right = "auto";
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      if (el.style.right === "auto") savePos(o.id, { left: parseFloat(el.style.left), top: parseFloat(el.style.top) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  });
  return { el, close };
}
