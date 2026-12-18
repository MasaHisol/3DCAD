// Markup commands (stage 3): markup-pin, markup-freehand, markup-arrow, markup-cloud,
// markup-dim, markup-stamp (placing tools) and markup-list (list panel with filters,
// status workflow, replies, CSV / PDF). Usable in the normal and the viewer mode.

import type { App } from "../app";
import type { Vec3 } from "../core/types";
import { h, promptDialog, toast } from "../ui/dom";
import { PropertyPanel } from "../ui/panel";
import type { Pick, ToolHandler } from "../viewer/viewport";
import type { Command } from "../commands/command";
import type { CommandInfo } from "../commands/features";
import { captureRef } from "../measure/notes";
import { vec } from "../mbd/resolve";
import { createMarkup } from "./model";
import type { MarkupAnchor, MarkupItem, MarkupKind, MarkupStroke, StampType } from "./types";
import { KIND_LABELS, STAMP_LABELS } from "./types";
import type { MarkupLayer } from "./layer";
import { MarkupListCommand } from "./listPanel";
export { exportMarkupCsv, exportMarkupPdf, markupReport } from "./exporting";

export const MARKUP_COMMAND_INFO: Record<string, CommandInfo> = {
  "markup-pin": { id: "markup-pin", label: "ピン", icon: "info" },
  "markup-freehand": { id: "markup-freehand", label: "手書き", icon: "edit" },
  "markup-arrow": { id: "markup-arrow", label: "矢印", icon: "line" },
  "markup-cloud": { id: "markup-cloud", label: "雲マーク", icon: "polygon" },
  "markup-dim": { id: "markup-dim", label: "寸法の指摘", icon: "dimension" },
  "markup-stamp": { id: "markup-stamp", label: "スタンプ", icon: "check" },
  "markup-list": { id: "markup-list", label: "指摘一覧", icon: "menu" },
};

const layer = (app: App): MarkupLayer => app.markup;

/** Anchor for a viewport pick (face / edge tracked by name in parts) or a free model point. */
export function anchorFor(app: App, p: Pick | null, point?: Vec3 | null): MarkupAnchor {
  if (p && app.env === "part" && (p.kind === "face" || p.kind === "edge")) {
    const ref = captureRef(app.bodies, { body: p.body, kind: p.kind, index: p.index });
    if (ref) {
      const base = ref.kind === "face" ? ref.ref.center : ref.ref.mid;
      return { type: "ref", ref, offset: vec.sub(p.point, base), point: p.point };
    }
  }
  const pt = p?.point ?? point;
  return pt ? { type: "point", point: pt } : { type: "screen" };
}

/** Add an item to the current document's markup (one undo step). */
export function addMarkup(app: App, kind: MarkupKind, anchor: MarkupAnchor, text: string, extra: { strokes?: MarkupItem["strokes"]; dim?: MarkupItem["dim"]; stamp?: StampType } = {}): MarkupItem {
  const L = layer(app);
  const it = createMarkup(L.items(), { kind, anchor, view: L.currentView(), author: L.author, text, ...extra });
  L.mutate(`${KIND_LABELS[kind]}を追加`, (items) => items.push(it));
  L.highlight = it.id;
  L.changed();
  return it;
}

abstract class MarkupTool implements Command {
  abstract readonly id: string;
  handler!: ToolHandler;
  protected panel: PropertyPanel;
  protected out: HTMLElement;
  constructor(protected app: App, title: string, icon: string, hint: string) {
    this.panel = new PropertyPanel(app.panelHost, title, icon, { onOk: () => app.finishCommand(this, true), onCancel: () => app.finishCommand(this, false) }, () => app.values());
    const s = this.panel.section("指摘");
    this.out = h("div", { class: "markup-out" }, hint);
    s.appendChild(this.out);
    app.vp.pickKinds = new Set(["face", "edge"]);
  }
  protected async ask(def = ""): Promise<string | null> {
    return promptDialog("指摘のコメント", "コメント", def);
  }
  protected done(it: MarkupItem) {
    this.out.textContent = `${it.no}. ${KIND_LABELS[it.kind]} を追加しました。続けて追加できます。`;
    toast(`指摘 ${it.no} を追加しました`, "ok");
  }
  ok() {
    this.close();
  }
  cancel() {
    this.close();
  }
  protected close() {
    layer(this.app).draft = null;
    layer(this.app).draw();
    this.panel.close();
  }
}

/** Pin (comment on a face / edge / point) and stamp (approve / reject). */
export class MarkupPinCommand extends MarkupTool {
  stamp: StampType = "approve";
  constructor(app: App, readonly id: "markup-pin" | "markup-stamp") {
    super(app, id === "markup-pin" ? "ピン" : "スタンプ", id === "markup-pin" ? "info" : "check", id === "markup-pin" ? "コメントを付ける面・エッジ (または位置) をクリックしてください。" : "スタンプを押す位置をクリックしてください。");
    if (id === "markup-stamp")
      this.panel.select(this.panel.section("スタンプ"), "種類", (["approve", "reject"] as const).map((v) => ({ value: v, label: STAMP_LABELS[v] })), this.stamp, (v) => (this.stamp = v as StampType)).dataset.markup = "stamp-type";
    this.handler = {
      cursor: "crosshair",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        void this.place(p, p ? null : (vp.surfacePoint(e)?.toArray() as Vec3 | undefined) ?? null);
      },
    };
  }
  /** Place at a pick (or a model point); `text` skips the comment dialog (tests). */
  async place(p: Pick | null, point: Vec3 | null = null, text?: string): Promise<MarkupItem | null> {
    const anchor = anchorFor(this.app, p, point);
    if (anchor.type === "screen") return toast("モデル上をクリックしてください", "warn"), null;
    const t = text ?? (await this.ask(this.id === "markup-stamp" ? STAMP_LABELS[this.stamp] : ""));
    if (t === null) return null;
    const it = addMarkup(this.app, this.id === "markup-pin" ? "pin" : "stamp", anchor, t, this.id === "markup-stamp" ? { stamp: this.stamp } : {});
    this.done(it);
    return it;
  }
}

/** Screen-space sketches tied to the current view: freehand, arrow, revision cloud. */
export class MarkupStrokeCommand extends MarkupTool {
  private stroke: MarkupStroke | null = null;
  private startPoint: Vec3 | null = null;
  constructor(app: App, readonly id: "markup-freehand" | "markup-arrow" | "markup-cloud") {
    super(app, MARKUP_COMMAND_INFO[id].label, MARKUP_COMMAND_INFO[id].icon, "ビュー上をドラッグして描きます。描いた図形は保存されたビューで表示されます (回転すると番号だけ表示)。");
    const kind = id.slice(7) as "freehand" | "arrow" | "cloud";
    const norm = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = app.vp.el.getBoundingClientRect();
      return [(e.clientX - r.left) / Math.max(1, r.width), (e.clientY - r.top) / Math.max(1, r.height)];
    };
    this.handler = {
      cursor: "crosshair",
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        this.stroke = { points: [norm(e)] };
        this.startPoint = (vp.surfacePoint(e)?.toArray() as Vec3 | undefined) ?? null;
        layer(app).draft = { kind, stroke: this.stroke };
        return true;
      },
      onPointerMove: (e) => {
        if (!this.stroke) return;
        const p = norm(e);
        if (kind === "freehand") this.stroke.points.push(p);
        else this.stroke.points[1] = p;
        layer(app).draw();
      },
      onPointerUp: () => {
        const s = this.stroke;
        this.stroke = null;
        layer(app).draft = null;
        if (s && s.points.length >= 2) void this.addStroke(s.points, this.startPoint);
        else layer(app).draw();
      },
    };
  }
  /** Add a stroke (normalised viewport points); anchored at `point` when it started on the model. */
  async addStroke(points: [number, number][], point: Vec3 | null = null, text?: string): Promise<MarkupItem | null> {
    const t = text ?? (await this.ask());
    if (t === null) return layer(this.app).draw(), null;
    const it = addMarkup(this.app, this.id.slice(7) as MarkupKind, point ? { type: "point", point } : { type: "screen" }, t, { strokes: [{ points }] });
    this.done(it);
    return it;
  }
}

/** Dimension remark: two model points, their distance and a comment. */
export class MarkupDimCommand extends MarkupTool {
  readonly id = "markup-dim";
  private first: Pick | null = null;
  constructor(app: App) {
    super(app, "寸法の指摘", "dimension", "1 点目 (面・エッジ上) をクリックしてください。");
    this.handler = {
      cursor: "crosshair",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const p = vp.pick(e);
        if (!p) return;
        if (!this.first) {
          this.first = p;
          vp.setSelection([p]);
          this.out.textContent = "2 点目をクリックしてください。";
          return;
        }
        const a = this.first;
        this.first = null;
        vp.setSelection([]);
        void this.setPoints(a, p);
      },
    };
  }
  async setPoints(a: Pick, b: Pick, text?: string): Promise<MarkupItem | null> {
    const value = vec.dist(a.point, b.point);
    const t = text ?? (await this.ask(`${value.toFixed(2)} mm → `));
    if (t === null) return null;
    const it = addMarkup(this.app, "dimension", anchorFor(this.app, a), t, { dim: { a: a.point, b: b.point, value } });
    this.done(it);
    return it;
  }
}

export function makeMarkupCommand(app: App, id: string): Command | null {
  switch (id) {
    case "markup-pin":
    case "markup-stamp":
      return new MarkupPinCommand(app, id);
    case "markup-freehand":
    case "markup-arrow":
    case "markup-cloud":
      return new MarkupStrokeCommand(app, id);
    case "markup-dim":
      return new MarkupDimCommand(app);
    case "markup-list":
      return new MarkupListCommand(app);
  }
  return null;
}
