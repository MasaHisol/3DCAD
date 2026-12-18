// Form fields: labelled number (units + validation), select, checkbox, colour, text.
import { h } from "../dom";
import { parseNumber, type NumberRule } from "./logic";

let seq = 0;
const nid = () => `kit-f-${++seq}`;

function row(label: string, ctl: HTMLElement, id: string, extra: (HTMLElement | null)[] = [], cls = "") {
  return h("div", { class: `kit-field field${cls}` }, h("label", { class: "kit-label field-label", for: id }, label), h("span", { class: "kit-ctl field-ctl" }, ctl, ...extra.filter((x): x is HTMLElement => !!x)));
}

export interface NumberFieldOptions extends NumberRule {
  label: string;
  value: number;
  unit?: string;
  step?: number;
  onChange: (v: number) => void;
}
export function numberField(o: NumberFieldOptions): { el: HTMLElement; input: HTMLInputElement; set: (v: number) => void } {
  const id = nid();
  const input = h("input", { id, class: "field-input", inputmode: "decimal", value: String(o.value), "aria-describedby": `${id}-e` });
  const err = h("span", { class: "kit-err", id: `${id}-e`, role: "alert" });
  const commit = () => {
    const r = parseNumber(input.value, o, o.unit);
    err.textContent = r.error ?? "";
    input.setAttribute("aria-invalid", String(!!r.error));
    if (r.value !== null) o.onChange(r.value);
  };
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    const r = parseNumber(input.value, {}, o.unit);
    if (r.value === null) return;
    e.preventDefault();
    const step = (o.step ?? 1) * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * (e.key === "ArrowUp" ? 1 : -1);
    let v = +(r.value + step).toFixed(6);
    if (o.min !== undefined) v = Math.max(o.min, v);
    if (o.max !== undefined) v = Math.min(o.max, v);
    input.value = String(v);
    commit();
  });
  const el = row(o.label, input, id, [o.unit ? h("span", { class: "kit-unit" }, o.unit) : null, err]);
  return { el, input, set: (v) => void (input.value = String(v)) };
}

export function selectField(o: { label: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }): { el: HTMLElement; select: HTMLSelectElement } {
  const id = nid();
  const select = h("select", { id, class: "field-input" });
  for (const x of o.options) select.appendChild(h("option", { value: x.value, selected: x.value === o.value }, x.label));
  select.addEventListener("change", () => o.onChange(select.value));
  return { el: row(o.label, select, id), select };
}

export function checkboxField(o: { label: string; value: boolean; onChange: (v: boolean) => void }): { el: HTMLElement; input: HTMLInputElement } {
  const input = h("input", { type: "checkbox", checked: o.value });
  input.addEventListener("change", () => o.onChange(input.checked));
  return { el: h("label", { class: "kit-field field check" }, input, h("span", {}, o.label)), input };
}

export function colorField(o: { label: string; value: string; onChange: (v: string) => void }): { el: HTMLElement; input: HTMLInputElement } {
  const id = nid();
  const input = h("input", { id, type: "color", value: o.value });
  input.addEventListener("input", () => o.onChange(input.value));
  return { el: row(o.label, input, id), input };
}

export function textField(o: { label: string; value: string; placeholder?: string; onChange: (v: string) => void }): { el: HTMLElement; input: HTMLInputElement } {
  const id = nid();
  const input = h("input", { id, class: "field-input", value: o.value, placeholder: o.placeholder });
  input.addEventListener("change", () => o.onChange(input.value));
  return { el: row(o.label, input, id), input };
}
