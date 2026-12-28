// 段階 8 コマンド提案: the suggestion bar (3-5 next commands over the viewport, keyboard reachable).
import type { App } from "../app";
import { getCommandDef, inCommandEnv, runCommand, shortcutOf } from "../commands/registry";
import { h, iconEl } from "../ui/dom";
import { emptyContext, rankSuggestions, type SuggestContext, type Suggestion, type UsageStats } from "./suggest";

/** The suggestion context of the app's current state. */
export function contextOf(app: App, last: string | null): SuggestContext {
  const env = app.env === "part" && app.mode === "sketch" ? "sketch" : app.env === "assembly" ? "assembly" : app.env === "drawing" ? "drawing" : "part";
  const c = emptyContext(env);
  c.last = last;
  c.hasModel = app.bodies.length > 0;
  if (env === "assembly") c.components = app.asm.doc.components.length;
  if (env === "sketch" && app.sketchEditor) {
    c.sketchEntities = app.sketchEditor.sk.entities.length;
    c.sketchSelected = app.sketchEditor.selected.size;
    return c;
  }
  for (const p of app.vp.selection) {
    const b = app.pickBodies[p.body];
    if (p.kind === "face") {
      const t = b?.faces[p.index]?.type ?? "";
      if (t === "PLANE") c.faces.planar++;
      else if (t === "CYLINDER" || t === "CYLINDRE") c.faces.cylindrical++;
      else c.faces.other++;
    } else if (p.kind === "edge") {
      const t = b?.edges[p.index]?.type ?? "";
      if (t === "CIRCLE") c.edges.circular++;
      else if (t === "LINE") c.edges.linear++;
      else c.edges.other++;
    } else if (p.kind === "point") c.vertices++;
    else if (p.kind === "plane") c.planes++;
  }
  for (const id of app.browserSelection) {
    const f = app.store.feature(id);
    if (f) c.features.push(f.type);
  }
  return c;
}

/** The command can be run now (environment, enabled, viewer mode). */
export function commandAvailable(app: App, id: string): boolean {
  const d = getCommandDef(id);
  if (!d || d.ribbon === false) return false;
  if (app.viewer.active && !d.viewer) return false;
  return inCommandEnv(app, d) && (!d.enabled || d.enabled(app));
}

export class SuggestBar {
  readonly el: HTMLElement;
  enabled = true;
  items: Suggestion[] = [];
  private dismissed = "";
  private sig = "";
  private raf = 0;

  constructor(
    private app: App,
    host: HTMLElement,
    private stats: () => UsageStats,
  ) {
    this.el = h("div", { class: "sg-bar", role: "toolbar", "aria-label": "コマンド提案" });
    this.el.addEventListener("keydown", (e) => this.barKey(e));
    host.appendChild(this.el);
  }

  /** Recomputes on the next frame. */
  schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => ((this.raf = 0), this.update()));
  }

  /** The ranked suggestions for the current state. */
  rank(n = 5): Suggestion[] {
    const s = this.stats();
    return rankSuggestions(contextOf(this.app, s.last), s, (id) => commandAvailable(this.app, id), n);
  }

  update() {
    const app = this.app;
    const off = !this.enabled || app.viewer.active || !!app.command || !!app.asm.command || app.env === "drawing";
    this.items = off ? [] : this.rank(5);
    const sig = this.items.map((s) => s.id).join(",");
    if (sig !== this.dismissed) this.dismissed = "";
    const show = this.items.length > 0 && !this.dismissed;
    this.el.classList.toggle("show", show);
    if (!show || sig === this.sig) return;
    this.sig = sig;
    const focused = this.el.contains(document.activeElement);
    this.el.replaceChildren(
      h("span", { class: "sg-title" }, iconEl("search"), "次の操作"),
      ...this.items.map((s, i) => {
        const d = getCommandDef(s.id)!;
        const key = shortcutOf(d);
        return h(
          "button",
          { class: "sg-btn", "data-cmd": s.id, title: `${d.label}: ${s.reason} (Alt+${i + 1})`, onClick: () => this.run(i) },
          iconEl(d.icon),
          h("span", { class: "sg-label" }, d.label),
          key ? h("kbd", {}, key) : null,
        );
      }),
      h("button", { class: "sg-close icon-btn", title: "提案を閉じる (Esc)", "aria-label": "提案を閉じる", onClick: () => this.dismiss() }, iconEl("close")),
    );
    if (focused) this.buttons()[0]?.focus();
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.el.querySelectorAll<HTMLButtonElement>(".sg-btn")];
  }

  run(i: number) {
    const s = this.items[i];
    const d = s && getCommandDef(s.id);
    if (!d) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    runCommand(this.app, d);
    this.schedule();
  }

  /** Hides the bar until the suggestions change. */
  dismiss() {
    this.dismissed = this.items.map((s) => s.id).join(",");
    this.el.classList.remove("show");
    if (this.el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  private barKey(e: KeyboardEvent) {
    const bs = this.buttons();
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") return void (e.preventDefault(), e.stopPropagation(), this.dismiss());
    if (e.key === "Tab" || e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      e.stopPropagation();
      const dir = e.key === "ArrowLeft" || (e.key === "Tab" && e.shiftKey) ? -1 : 1;
      bs[(i + dir + bs.length) % bs.length]?.focus();
    }
  }

  /** Global keys: Alt+1..5 runs a suggestion, Tab focuses the bar. True when handled. */
  key(e: KeyboardEvent): boolean {
    if (!this.el.classList.contains("show")) return false;
    if (e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[1-5]$/.test(e.code)) {
      const i = +e.code.slice(5) - 1;
      if (i < this.items.length) return this.run(i), true;
      return false;
    }
    if (e.key === "Tab" && !e.altKey && !e.ctrlKey && !e.metaKey && !this.el.contains(document.activeElement)) {
      const bs = this.buttons();
      (e.shiftKey ? bs[bs.length - 1] : bs[0])?.focus();
      return true;
    }
    return false;
  }
}
