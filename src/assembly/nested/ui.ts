// Nested assemblies and in-context design: the assembly environment hooks
// (sub-assembly commands, edit in place, placing a .3dca, saving a level as
// its own file, the in-context part command and its associative sync).
import * as THREE from "three";
import type { AssemblyEnv } from "../env";
import { uid } from "../../core/document";
import { openDocumentBytes, writeArchive } from "../../io/fileV2";
import { validateAssembly } from "../../core/validate";
import { writeFile } from "../../app/fileArchive";
import { pickFile, promptDialog, toast } from "../../ui/dom";
import { meshFaceRef } from "../toporef";
import type { AssemblyDocument } from "../types";
import { commonPath, compsIn, createSubassembly, dissolveSubassembly, exportTree, extractSubassembly, insertAssembly, listSubs, pathKey, renameSubassembly, subOf, type ExportNode } from "./nested";
import { inContextPart, linkedSketch, syncContext } from "./inContext";

export class NestedAsm {
  /** Sub-assembly edited in place (その場で編集): the others are shown dimmed, new components go in it. */
  editing: string[] | null = null;

  constructor(private env: AssemblyEnv) {}

  private get doc() {
    return this.env.doc;
  }

  /** The level the current selection is in (the sub-assembly the selected components share). */
  selectedLevel(): string[] {
    const comps = this.doc.components.filter((c) => this.env.selected.has(c.id));
    const p = commonPath(comps);
    // a whole sub-assembly selected (tree group row): that level
    return p.length ? p : (this.editing ?? []);
  }

  createFromSelection(name?: string): string[] | null {
    const ids = this.doc.components.filter((c) => this.env.selected.has(c.id)).map((c) => c.id);
    if (!ids.length) return (toast("サブアセンブリにするコンポーネントを選択してください", "warn"), null);
    let path: string[] = [];
    this.env.store.mutate("サブアセンブリを作成", (d) => (path = createSubassembly(d, ids, name ?? "サブアセンブリ")));
    toast(`${path.join(" / ")} を作成しました (${ids.length} 個)`, "ok");
    return path;
  }

  async createInteractive() {
    const name = await promptDialog("サブアセンブリを作成", "名前", "サブアセンブリ");
    if (name) this.createFromSelection(name);
  }

  dissolve(path = this.selectedLevel()) {
    if (!path.length) return void toast("解除するサブアセンブリのコンポーネントを選択してください", "warn");
    this.env.store.mutate("サブアセンブリを解除", (d) => dissolveSubassembly(d, path));
    if (this.editing && pathKey(this.editing).startsWith(pathKey(path))) this.editing = null;
  }

  rename(path: string[], name: string) {
    let to = path;
    this.env.store.mutate("サブアセンブリの名前変更", (d) => (to = renameSubassembly(d, path, name)));
    return to;
  }

  /** Rigid (moves as one body, default) or flexible (its components keep their own freedom). */
  setFlexible(path: string[], on: boolean) {
    this.env.store.mutate(on ? "柔軟にする" : "剛性にする", (d) => {
      const subs = listSubs(d);
      const s = subs.find((x) => pathKey(x.path) === pathKey(path));
      if (!s) return;
      if (on) s.flexible = true;
      else delete s.flexible;
      d.subassemblies = subs;
    });
  }

  /** Edit a sub-assembly in place: only its components are active, the rest are dimmed. */
  editInPlace(path: string[] | null) {
    this.editing = path && path.length ? path : null;
    const inside = new Set(this.editing ? compsIn(this.doc, this.editing).map((c) => c.id) : []);
    const others = this.editing ? this.doc.components.filter((c) => !inside.has(c.id)).map((c) => c.id) : [];
    this.env.viewing.transparent = new Set(others);
    this.env.render();
    this.env.app.refreshUI();
    this.env.app.status(this.editing ? `サブアセンブリ「${this.editing.join(" / ")}」をその場で編集中 — 終了は「編集を終了」` : "準備完了");
  }

  /** New components go in the level being edited. */
  placedPath(): string[] | undefined {
    return this.editing ? [...this.editing] : undefined;
  }

  /** Places another assembly file (.3dca) as a sub-assembly. */
  async placeAssembly(child: AssemblyDocument, source?: string): Promise<string[]> {
    const box = this.env.app.vp.modelBounds();
    const m = this.doc.components.length && !box.isEmpty() ? new THREE.Matrix4().makeTranslation(box.max.x + 20, 0, 0).toArray() : undefined;
    let path: string[] = [];
    const first = this.doc.components.length === 0;
    this.env.store.mutate("サブアセンブリを配置", (d) => {
      const n = d.components.length;
      path = insertAssembly(d, child, { name: `${child.name}:1`, matrix: m, parent: this.editing ?? [], source });
      if (first && d.components[n]) d.components[n].grounded = true;
    });
    toast(`${child.name} をサブアセンブリとして配置しました (コンポーネント ${compsIn(this.doc, path).length} 個)`, "ok");
    return path;
  }

  async placeAssemblyFile() {
    const f = await pickFile(".3dca,.json");
    if (!f) return;
    try {
      const r = await openDocumentBytes(new Uint8Array(await f.arrayBuffer()));
      if (r.kind !== "assembly") throw new Error("アセンブリ ファイル (.3dca) ではありません");
      await this.placeAssembly(validateAssembly(r.doc).doc, f.name);
    } catch (e) {
      toast(`配置できませんでした: ${(e as Error).message}`, "error");
    }
  }

  /** A sub-assembly as its own document (for 「開く」 / 別ファイルに保存). */
  extract(path: string[]): AssemblyDocument {
    return extractSubassembly(this.doc, path);
  }

  async saveAs(path = this.selectedLevel()) {
    if (!path.length) return void toast("保存するサブアセンブリのコンポーネントを選択してください", "warn");
    const doc = this.extract(path);
    const data = await writeArchive({ kind: "assembly", name: doc.name, doc });
    if (await writeFile(`${doc.name}.3dca`, data, "application/zip")) toast(`${doc.name}.3dca を保存しました`, "ok");
  }

  /** Opens a sub-assembly as its own document (the current one is replaced; save first). */
  open(path = this.selectedLevel()) {
    if (!path.length) return void toast("開くサブアセンブリのコンポーネントを選択してください", "warn");
    this.env.app.loadAssembly(this.extract(path), `${path[path.length - 1]}.3dca`);
  }

  /** STEP export tree (sub-assemblies as products), or null for a flat assembly. */
  stepTree(): ExportNode[] | null {
    const comps = this.doc.components.filter((c) => c.visible !== false);
    return comps.some((c) => c.path?.length) ? exportTree(this.doc, comps) : null;
  }

  // --------------------------------------------------------- in context ---

  /**
   * Creates a part in the assembly context: its sketch is the outline of the
   * given face of `compId` (offset by `offset` mm), extruded `depth` mm, and
   * stays linked to that face.
   */
  async createInContext(compId: string, faceRef: import("../../core/types").FaceRef, opts: { name?: string; depth?: number; offset?: number } = {}): Promise<string | null> {
    const env = this.env;
    const ref = this.doc.components.find((c) => c.id === compId);
    const bodies = ref && env.parts.get(ref.partId)?.bodies;
    if (!ref || !bodies?.length) return null;
    const link = { comp: compId, face: faceRef, sketch: "ctx-sketch", ...(opts.offset ? { offset: opts.offset } : {}) };
    const s = linkedSketch(link, bodies, ref.matrix, ref.matrix);
    if (!s) return (toast("平面の面を選択してください", "warn"), null);
    const name = opts.name ?? `パーツ${this.doc.parts.length + 1}`;
    const doc = inContextPart(name, s.plane, s.entities, opts.depth ?? 10);
    const id = uid("pt");
    const cid = uid("cm");
    env.store.mutate("アセンブリ上でパーツを作成", (d) => {
      d.parts.push({ id, name, kind: "part", doc, context: { ...link, face: { ...faceRef, ...(s.name ? { name: s.name } : {}) } } });
      d.components.push({ id: cid, name: `${name}:1`, partId: id, matrix: ref.matrix.slice(), grounded: false, ...(this.editing ? { path: [...this.editing] } : {}) });
      // fixed to the referenced component (it moves with it)
      const g = { geom: "plane" as const, point: [0, 0, 0] as [number, number, number], dir: [0, 0, 1] as [number, number, number] };
      d.constraints.push({ id: uid("ac"), name: `剛性 (参照):${name}`, type: "rigid", a: { ...g, comp: compId, label: ref.name }, b: { ...g, comp: cid, label: name }, offset: "0", rel: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] });
    });
    env.select([cid]);
    toast(`${name} を作成しました — ${ref.name} の面に関連付けられています (参照先の変更に追従)`, "ok");
    return id;
  }

  /** Command: pick a planar face of a component, then the part is created on it. */
  startInContext() {
    const env = this.env;
    const app = env.app;
    app.cancelAsmCommand();
    if (!this.doc.components.length) return void toast("参照するコンポーネントがありません", "warn");
    app.status("新しいパーツの基準にする、他のコンポーネントの平面を選択 (Esc で取り消し)");
    app.vp.pickKinds = new Set(["face"]);
    const done = () => {
      app.vp.pickFilter = null;
      app.vp.tool = env.tool;
      env.command = null;
      app.status("準備完了");
    };
    env.command = { id: "incontext", cancel: done, ok: done };
    app.vp.pickFilter = (pk) => {
      const m = env.bodyMap[pk.body];
      const c = m && this.doc.components.find((x) => x.id === m.comp);
      return !!c && env.parts.get(c.partId)?.bodies[m.local]?.faces[pk.index]?.type === "PLANE";
    };
    app.vp.tool = {
      cursor: "crosshair",
      onPointerMove: (e, vp) => vp.setHover(vp.pick(e)),
      onPointerDown: (e, vp) => {
        if (e.button !== 0) return;
        const pk = vp.pick(e);
        const m = pk && env.bodyMap[pk.body];
        if (!pk || !m) return;
        const c = this.doc.components.find((x) => x.id === m.comp)!;
        const body = env.parts.get(c.partId)!.bodies[m.local];
        done();
        void this.createInContext(c.id, meshFaceRef(body, pk.index));
      },
    };
  }

  /** Re-resolves in-context links after the parts were rebuilt; true when a linked part changed. */
  syncContext(): boolean {
    if (!this.doc.parts.some((p) => p.context)) return false;
    const r = syncContext(this.doc, (id) => this.env.parts.get(id)?.bodies);
    if (!r.changed.length) return false;
    this.env.store.patch((d) => (d.parts = r.parts), "solve");
    return true;
  }

  /** Browser label suffix of a sub-assembly level (rigid / flexible, file). */
  levelInfo(path: string[]): string {
    const s = subOf(this.doc, path);
    return [s?.flexible ? "柔軟" : "", s?.source ?? ""].filter(Boolean).join(" · ");
  }
}
