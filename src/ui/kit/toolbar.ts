// Toolbar / ButtonGroup / Tabs with roving keyboard navigation.
import { h, iconEl } from "../dom";

export interface ToolButton {
  label: string;
  icon?: string;
  title?: string;
  class?: string;
  data?: Record<string, string>;
  onClick: () => void;
}
function button(b: ToolButton): HTMLButtonElement {
  const el = h("button", { class: `btn${b.class ? ` ${b.class}` : ""}`, title: b.title, "aria-label": b.icon && !b.label ? b.title : undefined }, b.icon ? iconEl(b.icon) : null, b.label);
  for (const [k, v] of Object.entries(b.data ?? {})) el.dataset[k] = v;
  el.addEventListener("click", b.onClick);
  return el;
}

/** Arrow-key navigation between the buttons of a toolbar/tablist. */
function rove(root: HTMLElement, sel: string) {
  root.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const items = [...root.querySelectorAll<HTMLElement>(sel)];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    const n = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
    items[n].focus();
    if (root.getAttribute("role") === "tablist") items[n].click();
  });
}

export function toolbar(label: string, items: (ToolButton | HTMLElement)[], cls = ""): HTMLElement {
  const el = h("div", { class: `kit-toolbar${cls ? ` ${cls}` : ""}`, role: "toolbar", "aria-label": label });
  for (const it of items) el.appendChild(it instanceof HTMLElement ? it : button(it));
  rove(el, ":scope > button");
  return el;
}

/** Exclusive toggle buttons (aria-pressed); `active` class kept for legacy CSS. */
export function buttonGroup(label: string, opts: { value: string; label: string; class?: string }[], value: string, onChange: (v: string) => void): HTMLElement {
  const el = h("div", { class: "kit-btn-group", role: "group", "aria-label": label });
  const set = (v: string) =>
    el.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.mode === v;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    });
  for (const o of opts) {
    const b = h("button", { class: `btn${o.class ? ` ${o.class}` : ""}`, "data-mode": o.value }, o.label);
    b.addEventListener("click", () => (set(o.value), onChange(o.value)));
    el.appendChild(b);
  }
  set(value);
  return el;
}

export function tabs(label: string, pages: { id: string; label: string; render: () => HTMLElement }[], active = pages[0]?.id): { el: HTMLElement; select: (id: string) => void } {
  const list = h("div", { role: "tablist", "aria-label": label });
  const panelEl = h("div", { role: "tabpanel" });
  const el = h("div", { class: "kit-tabs" }, list, panelEl);
  const select = (id: string) => {
    list.querySelectorAll<HTMLElement>("[role=tab]").forEach((t) => {
      const on = t.dataset.tab === id;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      if (on) panelEl.setAttribute("aria-labelledby", t.id);
    });
    panelEl.replaceChildren(pages.find((p) => p.id === id)?.render() ?? "");
  };
  for (const p of pages) {
    const t = h("button", { role: "tab", id: `kit-tab-${p.id}`, "data-tab": p.id }, p.label);
    t.addEventListener("click", () => select(p.id));
    list.appendChild(t);
  }
  rove(list, "[role=tab]");
  if (active) select(active);
  return { el, select };
}
