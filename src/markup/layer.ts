// Markup state of the open documents (part / assembly) and its overlay in the viewport.
// Edits are recorded in the document's history under the "markup" domain as non-dirty
// steps: they never mark the model modified (the viewer mode can mark up a read-only
// model); the markup is written into the document (`doc.markup`) when it is saved or
// autosaved (syncToDocs). Face / edge anchors are re-resolved after every rebuild.

import * as THREE from "three";
import type { App } from "../app";
import type { Vec3 } from "../core/types";
import type { Patch } from "../core/history";
import { loadMarkup, resolveAnchors, serializeMarkup } from "./model";
import { markupSvg, type Projector } from "./svg";
import type { MarkupItem, MarkupStroke, MarkupView } from "./types";

const AUTHOR_KEY = "3dcad.markup.author";

export class MarkupLayer {
  private part: MarkupItem[] = [];
  private asm: MarkupItem[] = [];
  readonly svg: SVGSVGElement;
  visible = true;
  highlight: string | null = null;
  /** Live stroke of the running drawing command (normalised screen coordinates). */
  draft: { kind: "freehand" | "arrow" | "cloud"; stroke: MarkupStroke } | null = null;
  /** Unsaved markup changes (the model itself stays unmodified). */
  dirty = false;
  /** Number of anchor re-resolutions done (tests). */
  reresolved = 0;
  /** Non-native file viewed in the viewer mode (STEP, STL …): markup is saved as its sidecar. */
  source: string | null = null;
  onChange: (() => void) | null = null;
  onPinClick: ((id: string) => void) | null = null;
  private lastBodies: unknown = null;

  constructor(private app: App) {
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.classList.add("markup-overlay");
    this.svg.setAttribute("style", "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:4;overflow:visible");
    app.vp.el.appendChild(this.svg);
    app.vp.viewListeners.add(() => this.draw());
    this.svg.addEventListener("click", (e) => {
      const id = (e.target as Element).closest("[data-markup]")?.getAttribute("data-markup");
      if (id) this.onPinClick?.(id);
    });
    app.store.on((r) => r === "load" && this.load("part"));
    app.asm.store.on((r) => r === "load" && this.load("asm"));
    this.load("part", false);
  }

  get author(): string {
    try {
      return localStorage.getItem(AUTHOR_KEY) || "ユーザー";
    } catch {
      return "ユーザー";
    }
  }
  set author(v: string) {
    try {
      localStorage.setItem(AUTHOR_KEY, v);
    } catch {
      /* storage unavailable */
    }
  }

  /** Replace the current document's markup (sidecar loaded): not an undo step, not dirty. */
  replaceItems(items: MarkupItem[]) {
    if (this.isAsm) this.asm = items;
    else this.part = items;
    this.lastBodies = null;
    this.dirty = false;
    this.changed();
  }

  private load(which: "part" | "asm", notify = true) {
    const doc = which === "part" ? this.app.store.doc : this.app.asm.doc;
    const items = loadMarkup((doc as { markup?: unknown }).markup);
    if (which === "part") this.part = items;
    else this.asm = items;
    this.dirty = false;
    this.lastBodies = null;
    if (notify) this.changed();
  }

  private get isAsm() {
    return this.app.env === "assembly";
  }

  /** Items of the document shown in the current environment. */
  items(): MarkupItem[] {
    return this.isAsm ? this.asm : this.part;
  }

  /** Write the markup into the documents before they are saved / autosaved (no history, no event). */
  syncToDocs() {
    const put = (doc: { markup?: unknown }, items: MarkupItem[]) => {
      if (items.length) doc.markup = serializeMarkup(items);
      else delete doc.markup;
    };
    put(this.app.store.doc as { markup?: unknown }, this.part);
    put(this.app.asm.doc as { markup?: unknown }, this.asm);
  }

  /** One undoable, non-dirty step on the markup of the current document. */
  mutate(label: string, fn: (items: MarkupItem[]) => void) {
    const asm = this.isAsm;
    const get = () => (asm ? this.asm : this.part);
    const set = (v: MarkupItem[]) => (asm ? (this.asm = v) : (this.part = v));
    const before = JSON.stringify(get());
    fn(get());
    const after = JSON.stringify(get());
    if (before === after) return;
    const patch: Patch = {
      domain: "markup",
      dirty: false,
      bytes: (before.length + after.length) * 2,
      undo: () => (set(JSON.parse(before)), this.changed()),
      redo: () => (set(JSON.parse(after)), this.changed()),
    };
    (asm ? this.app.asm.store : this.app.store).history.add(label, patch);
    this.dirty = true;
    this.changed();
    this.app.scheduleAutosave();
  }

  changed() {
    this.draw();
    this.onChange?.();
    this.app.refreshUI?.();
  }

  /** After a rebuild: re-attach face / edge anchors (part documents). */
  refresh() {
    if (this.app.env === "part" && this.app.bodies !== this.lastBodies && this.app.bodies.length) {
      this.lastBodies = this.app.bodies;
      resolveAnchors(this.part, this.app.bodies);
      this.reresolved++;
      this.onChange?.();
    }
    this.draw();
  }

  // ------------------------------------------------------------- camera ---

  currentView(): MarkupView {
    const v = this.app.vp.view;
    return { target: [v.target.x, v.target.y, v.target.z], quat: [v.quat.x, v.quat.y, v.quat.z, v.quat.w], height: v.height };
  }

  /** The viewport shows (about) the saved view: screen-space strokes are drawn only then. */
  viewMatches(s: MarkupView): boolean {
    const v = this.app.vp.view;
    const q = new THREE.Quaternion(...s.quat);
    const dq = Math.abs(q.dot(v.quat));
    const d = v.target.distanceTo(new THREE.Vector3(...s.target));
    return dq > 0.99995 && d < s.height * 0.01 && Math.abs(v.height / s.height - 1) < 0.01;
  }

  /** Restore an item's view (instant or animated) and highlight it. */
  goTo(id: string, animate = true) {
    const it = this.items().find((x) => x.id === id);
    if (!it) return;
    this.highlight = id;
    const to = { target: new THREE.Vector3(...it.view.target), quat: new THREE.Quaternion(...it.view.quat), height: it.view.height };
    if (animate) this.app.vp.animateTo(to, 300);
    else {
      this.app.vp.view = to;
      this.app.vp.anim = null;
      this.app.vp.updateCamera();
    }
    this.changed();
  }

  // ------------------------------------------------------------ drawing ---

  projector(): Projector {
    const vp = this.app.vp;
    const r = vp.el.getBoundingClientRect();
    return {
      w: r.width,
      h: r.height,
      project: (p: Vec3) => {
        const v = new THREE.Vector3(...p).project(vp.camera);
        return v.z > 1 ? null : { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height };
      },
    };
  }

  get active(): boolean {
    return this.visible && (this.app.env === "part" || this.app.env === "assembly") && this.app.mode !== "sketch";
  }

  draw() {
    if (!this.active) return void (this.svg.innerHTML = "");
    this.svg.innerHTML = markupSvg(this.items(), this.projector(), (it) => this.viewMatches(it.view), this.highlight, this.draft);
  }

  /** SVG of the given items for a screenshot of the current view (report). */
  svgFor(items: MarkupItem[]): string {
    const pr = this.projector();
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${pr.w}" height="${pr.h}" viewBox="0 0 ${pr.w} ${pr.h}">${markupSvg(items, pr, () => true, items[0]?.id ?? null, null)}</svg>`;
  }
}
