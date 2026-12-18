// HTML viewer: PMI and measure-note graphics (lines in the scene, labels in an HTML overlay),
// measurement labels and the markup overlay (the app's markup SVG drawing, src/markup/svg.ts).
import { BufferGeometry, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments, Quaternion, Vector3 } from "three";
import { markupSvg } from "../markup/svg";
import type { MarkupItem, MarkupView } from "../markup/types";
import type { HvAnnoLayer } from "./payload";
import { measureText, type MeasureTool } from "./measure";
import type { HvScene } from "./scene";

export class AnnoLayer {
  readonly group = new Group();
  readonly labels: HTMLElement[] = [];
  visible = true;

  constructor(private s: HvScene, host: HTMLElement, readonly data: HvAnnoLayer, cls: string) {
    for (const l of data.lines) {
      const g = new BufferGeometry();
      g.setAttribute("position", new Float32BufferAttribute(l.pts, 3));
      const ls = new LineSegments(g, new LineBasicMaterial({ color: l.color, depthTest: false, transparent: true }));
      ls.renderOrder = 20;
      this.group.add(ls);
    }
    s.scene.add(this.group);
    for (const lb of data.labels) {
      const el = document.createElement("div");
      el.className = `hv-lbl ${cls}`;
      el.textContent = lb.text;
      if (lb.color) el.style.color = lb.color;
      host.appendChild(el);
      this.labels.push(el);
    }
  }

  setVisible(on: boolean) {
    this.visible = this.group.visible = on;
    this.s.invalidate();
  }

  place() {
    this.data.labels.forEach((lb, i) => {
      const el = this.labels[i];
      el.style.display = this.visible ? "" : "none";
      if (!this.visible) return;
      const p = this.s.project(lb.p);
      el.style.left = `${p.x}px`;
      el.style.top = `${p.y}px`;
    });
  }
}

/** Labels of the viewer's own measurements. */
export function placeMeasureLabels(s: HvScene, host: HTMLElement, m: MeasureTool) {
  while (host.children.length > m.results.length) host.lastElementChild!.remove();
  m.results.forEach((r, i) => {
    let el = host.children[i] as HTMLElement | undefined;
    if (!el) {
      el = document.createElement("div");
      el.className = "hv-lbl meas";
      el.dataset.measure = String(i);
      host.appendChild(el);
    }
    el.textContent = measureText(r);
    const p = s.project(r.a.clone().add(r.b).multiplyScalar(0.5));
    el.style.left = `${p.x}px`;
    el.style.top = `${p.y}px`;
  });
}

export class MarkupOverlay {
  readonly svg: SVGSVGElement;
  visible = true;
  highlight: string | null = null;

  constructor(private s: HvScene, host: HTMLElement, readonly items: MarkupItem[]) {
    this.svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.svg.setAttribute("class", "hv-markup");
    host.appendChild(this.svg);
  }

  /** Same test as the app (markup/layer.ts viewMatches): strokes show in their saved view. */
  private inView(v: MarkupView): boolean {
    const cur = this.s.view;
    const dq = Math.abs(new Quaternion(...v.quat).dot(cur.quat));
    const d = cur.target.distanceTo(new Vector3(...v.target));
    return dq > 0.9999 && d < v.height * 0.02 && Math.abs(cur.height / v.height - 1) < 0.02;
  }

  draw() {
    if (!this.visible) return void (this.svg.innerHTML = "");
    const { w, h } = this.s.size();
    this.svg.innerHTML = markupSvg(this.items, { w, h, project: (p) => this.s.project(p) }, (it) => this.inView(it.view), this.highlight, null);
  }

  goTo(id: string) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    this.highlight = id;
    this.s.setCamera(it.view, true);
  }
}
