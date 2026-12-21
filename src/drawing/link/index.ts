// 2D <-> 3D link of the drawing environment (stage 4): "3D で表示".
import type { BodyMesh } from "../../kernel/protocol";
import { toast } from "../../ui/dom";
import type { Sheet } from "../types";
import { LinkPreview } from "./preview";
import { linkTargets } from "./targets";

export { linkTargets, edgeOfRef, facesOfEdge, type LinkTargets } from "./targets";

export interface LinkSource {
  host: () => HTMLElement;
  source: () => "part" | "assembly";
  sheet: () => Sheet;
  selected: () => Set<string>;
  bodies: () => BodyMesh[];
}

export class DrawingLink {
  private _preview: LinkPreview | null = null;
  private lastKey = "";

  constructor(private src: LinkSource) {}

  get preview(): LinkPreview {
    return (this._preview ??= new LinkPreview(this.src.host()));
  }

  private usable(): boolean {
    if (this.src.source() !== "part" || this.src.sheet().part) {
      toast("3D で表示は部品の図面で使えます (アセンブリ図面は未対応)", "info");
      return false;
    }
    if (!this.src.bodies().length) {
      toast("表示する 3D モデルがありません", "info");
      return false;
    }
    return true;
  }

  /** Command: open the preview for the current selection. */
  show() {
    if (!this.usable()) return;
    if (!this.src.selected().size) toast("寸法またはビューを選択すると、対応する 3D の面・エッジを強調表示します", "info");
    this.lastKey = "";
    this.sync(true);
  }

  /** Called after each drawing redraw: follows the selection while the preview is open. */
  sync(force = false) {
    if ((!force && !this._preview?.open) || this.src.source() !== "part") return;
    const bodies = this.src.bodies();
    const sel = [...this.src.selected()];
    const key = `${sel.join(",")}|${bodies.map((b) => b.edges.length).join(",")}|${bodies.length && bodies[0].positions.length}`;
    if (key === this.lastKey && this.preview.open && this.preview.shown === bodies) return;
    this.lastKey = key;
    this.preview.show(bodies, linkTargets(this.src.sheet(), sel, bodies));
  }

  close() {
    this._preview?.close();
  }
}
