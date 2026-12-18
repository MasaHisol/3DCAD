// Dialog: modal window with focus trap, Esc (cancel) / Enter (primary), aria
// labelling, drag by the header, and focus restored to the opener on close.
import { h, iconEl } from "../dom";
import { icon } from "../icons";

export interface DialogButton {
  label: string;
  primary?: boolean;
  onClick?: () => boolean | void | Promise<boolean | void>;
}
export interface DialogOptions {
  title: string;
  icon?: string;
  body: HTMLElement;
  width?: number;
  buttons?: DialogButton[];
  onClose?: () => void;
  resizable?: boolean;
}

let seq = 0;
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
/** Visible focusable descendants, in tab order. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
}

export function dialog(o: DialogOptions): { close: () => void; el: HTMLElement } {
  const opener = document.activeElement as HTMLElement | null;
  const id = `kit-dlg-${++seq}`;
  const back = h("div", { class: "modal-back" });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    o.onClose?.();
    if (opener && opener.isConnected) opener.focus();
  };
  const buttons = o.buttons ?? [{ label: "閉じる", primary: true }];
  const run = async (b: DialogButton) => {
    const r = await b.onClick?.();
    if (r !== false) close();
  };
  const footer = h("div", { class: "modal-foot" });
  for (const b of buttons) footer.appendChild(h("button", { class: "btn" + (b.primary ? " primary" : ""), onClick: () => run(b) }, b.label));
  const win = h(
    "div",
    { class: "modal" + (o.resizable ? " resizable" : ""), role: "dialog", "aria-modal": "true", "aria-labelledby": `${id}-t`, style: `width:${o.width ?? 520}px` },
    h("div", { class: "modal-head" }, o.icon ? iconEl(o.icon) : null, h("h2", { id: `${id}-t` }, o.title), h("button", { class: "icon-btn", title: "閉じる", "aria-label": "閉じる", onClick: close, html: icon("close") })),
    h("div", { class: "modal-body" }, o.body),
    footer,
  );
  const onKey = (e: KeyboardEvent) => {
    // only the top-most dialog reacts
    if (document.querySelector(".modal-back:last-of-type") !== back) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    } else if (e.key === "Tab") {
      const f = focusables(win);
      if (!f.length) return;
      const i = f.indexOf(document.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) (e.preventDefault(), f[f.length - 1].focus());
      else if (!e.shiftKey && (i === f.length - 1 || i < 0)) (e.preventDefault(), f[0].focus());
    } else if (e.key === "Enter" && !e.isComposing) {
      const t = e.target as HTMLElement;
      // Enter = primary button, except inside multi-line text, selects or on another button
      if (!win.contains(t) || t.closest("textarea, select, button, a, [contenteditable]")) return;
      const p = buttons.find((b) => b.primary);
      if (!p || t.dataset.noEnter !== undefined) return;
      e.preventDefault();
      e.stopPropagation();
      void run(p);
    }
  };
  document.addEventListener("keydown", onKey, true);
  back.appendChild(win);
  back.addEventListener("pointerdown", (e) => {
    if (e.target === back) close();
  });
  document.body.appendChild(back);
  const head = win.querySelector(".modal-head") as HTMLElement;
  head.addEventListener("pointerdown", (e) => {
    if ((e.target as HTMLElement).closest("button")) return;
    const r = win.getBoundingClientRect();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    win.style.position = "fixed";
    win.style.margin = "0";
    const mv = (ev: PointerEvent) => {
      win.style.left = `${ev.clientX - ox}px`;
      win.style.top = `${ev.clientY - oy}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  });
  (win.querySelector(".modal-body input, .modal-body select, button.primary") as HTMLElement | null)?.focus();
  return { close, el: win };
}
