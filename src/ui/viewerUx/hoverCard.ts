// Component properties on hover (段階 3 閲覧 UX): after the pointer rests on a part for
// `delayMs`, a card shows its name, part number, material and approximate mass.
import type { App } from "../../app";
import { h } from "../dom";
import { componentInfo, ensureStyle } from "./common";

let card: HTMLElement | null = null;
export const hideHoverCard = () => card?.remove();

export function installHoverCard(app: App, enabled: () => boolean, delayMs = 650) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const el = app.vp.el;
  el.addEventListener("pointermove", (e) => {
    hideHoverCard();
    if (timer) clearTimeout(timer);
    if (!enabled() || e.buttons || app.command) return;
    const at = { clientX: e.clientX, clientY: e.clientY };
    timer = setTimeout(() => {
      timer = null;
      const p = app.vp.pick(at, new Set(["face"]));
      const info = p && p.body >= 0 ? componentInfo(app, p.body) : null;
      if (!info) return;
      ensureStyle();
      card = h("div", { class: "vw-hovercard", role: "tooltip" }, h("b", {}, info.title), h("table", {}, ...info.rows.map(([k, v]) => h("tr", {}, h("th", {}, k), h("td", {}, v)))));
      card.style.left = `${Math.min(at.clientX + 16, innerWidth - 310)}px`;
      card.style.top = `${Math.min(at.clientY + 18, innerHeight - 120)}px`;
      document.body.appendChild(card);
    }, delayMs);
  });
  for (const ev of ["pointerleave", "pointerdown", "wheel"]) el.addEventListener(ev, () => (timer && clearTimeout(timer), (timer = null), hideHoverCard()));
}
