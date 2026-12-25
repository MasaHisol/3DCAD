// U2 設計の再利用ライブラリ: register the current document, browse (thumbnails / search),
// place with parameter overrides, import / export a library pack (.3dclib).
import type { App } from "../../app";
import { uid } from "../../core/document";
import { formatNumber } from "../../core/expr";
import { evaluateParams } from "../../core/params";
import type { PartDocument } from "../../core/types";
import { rebuildVariant } from "../../param/service";
import { download, h, iconEl, modal, pickFile, toast } from "../../ui/dom";
import { applyOverrides, exposableParams, KIND_LABEL, matches, packLibrary, readPack, type LibItem, type LibKind } from "./model";
import { deleteItem, listItems, saveItem, storageLabel } from "./store";

/** Small PNG of the current view. */
function thumbnail(app: App, size = 160): string | undefined {
  try {
    const url = app.vp.screenshot();
    const img = new Image();
    img.src = url;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    if (!g || !img.complete || !img.width) return url;
    const s = Math.min(size / img.width, size / img.height);
    g.drawImage(img, (size - img.width * s) / 2, (size - img.height * s) / 2, img.width * s, img.height * s);
    return c.toDataURL("image/png");
  } catch {
    return undefined;
  }
}

export interface RegisterOptions {
  name?: string;
  kind?: LibKind;
  category?: string;
  tags?: string[];
  /** Exposed parameter names (default: every user parameter). */
  exposed?: string[];
  description?: string;
}

/** Registers the open part (standard part / template) or assembly (mechanism block). */
export async function registerCurrent(app: App, o: RegisterOptions = {}): Promise<LibItem> {
  const asm = app.env === "assembly";
  const doc = structuredClone(asm ? app.asm.doc : app.store.doc);
  const all = exposableParams(doc);
  const names = o.exposed ?? all.map((p) => p.name);
  const item: LibItem = {
    id: uid("lib").replace(/[^A-Za-z0-9_-]/g, ""),
    name: o.name?.trim() || doc.name,
    kind: o.kind ?? (asm ? "block" : "part"),
    category: o.category?.trim() || (asm ? "機構ブロック" : "社内標準"),
    tags: o.tags ?? [],
    ...(o.description ? { description: o.description } : {}),
    exposed: all.filter((p) => names.includes(p.name)),
    doc,
    thumbnail: thumbnail(app),
    created: Date.now(),
  };
  await saveItem(item);
  return item;
}

let placed = 0;

/** Places an item: assembly -> component (part) / sub-assembly (block); part -> derived body (STEP import feature); template -> new document. */
export async function placeItem(app: App, item: LibItem, overrides: Record<string, string> = {}): Promise<string> {
  const p = applyOverrides(item, overrides);
  const tag = Object.entries(overrides).filter(([, v]) => v.trim()).map(([k, v]) => `${k}=${v}`).join(",");
  if (item.kind === "template" && p.kind === "part") {
    p.doc.name = item.name;
    app.openPartDocument(p.doc);
    return "template";
  }
  if (app.env === "assembly") {
    if (p.kind === "assembly") {
      p.doc.name = `${item.name}${++placed > 1 || tag ? `_${placed}` : ""}`;
      const path = await app.asm.nested.placeAssembly(p.doc, `${item.name}.3dclib`);
      return path.join("/");
    }
    if (tag) {
      p.doc.name = `${item.name} (${tag})`;
      const pn = p.doc.iprops["パーツ番号"] || item.name;
      p.doc.iprops["パーツ番号"] = `${pn}-${tag}`;
    }
    app.asm.placeDocument(p.doc);
    return p.doc.name;
  }
  if (p.kind === "assembly") throw new Error("機構ブロックはアセンブリに配置してください");
  return placeDerived(app, p.doc, tag ? `${item.name} (${tag})` : item.name);
}

/** Part into part: the variant is rebuilt in its own engine and inserted as a derived (STEP) body. */
export async function placeDerived(app: App, doc: PartDocument, name: string): Promise<string> {
  const key = "lib-derive";
  try {
    const r = await rebuildVariant(app, doc, key);
    if (!r.bodies) throw new Error(Object.values(r.errors)[0] ?? "形状がありません");
    const buf = await app.kernel.job<ArrayBuffer>("派生ボディの作成", { kind: "export", format: "step", name, key });
    const data = new TextDecoder().decode(buf);
    const id = uid("im");
    app.store.mutate(`ライブラリから配置: ${name}`, (d) => app.store.insertFeature(d, { id, type: "import", name, format: "step", fileName: `${name}.step`, data }));
    return id;
  } finally {
    void app.kernel.dropEngine(key).catch(() => undefined);
  }
}

// ------------------------------------------------------------------ dialogs ---
export function openRegister(app: App) {
  const asm = app.env === "assembly";
  const doc = asm ? app.asm.doc : app.store.doc;
  const params = exposableParams(doc);
  const name = h("input", { class: "field-input ulib-name", value: doc.name }) as HTMLInputElement;
  const kind = h("select", { class: "field-input ulib-kind" }) as HTMLSelectElement;
  for (const k of (asm ? ["block"] : ["part", "template"]) as LibKind[]) kind.appendChild(h("option", { value: k }, KIND_LABEL[k]));
  const cat = h("input", { class: "field-input ulib-cat", value: asm ? "機構ブロック" : "社内標準" }) as HTMLInputElement;
  const tags = h("input", { class: "field-input ulib-tags", placeholder: "カンマ区切り" }) as HTMLInputElement;
  const checks = params.map((p) => ({ p, cb: h("input", { type: "checkbox", checked: true, "data-exp": p.name }) as HTMLInputElement }));
  const row = (label: string, ctl: HTMLElement) => h("label", { class: "field" }, h("span", { class: "field-label" }, label), h("span", { class: "field-ctl" }, ctl));
  modal({
    title: "ライブラリに登録",
    icon: "library",
    width: 480,
    body: h(
      "div",
      { class: "ulib-reg" },
      row("名前", name),
      row("種類", kind),
      row("分類", cat),
      row("タグ", tags),
      h("div", { class: "muted" }, "配置時に変えられるパラメータ:"),
      h("div", { class: "rl-chips" }, ...checks.map(({ p, cb }) => h("label", { class: "chip" }, cb, ` ${p.name} = ${p.expr}`))),
      params.length ? null : h("div", { class: "muted" }, "ユーザー パラメータがありません (パラメータ表で追加すると配置時に変えられます)"),
    ),
    buttons: [
      {
        label: "登録",
        primary: true,
        onClick: async () => {
          const it = await registerCurrent(app, { name: name.value, kind: kind.value as LibKind, category: cat.value, tags: tags.value.split(/[,、]/).map((s) => s.trim()).filter(Boolean), exposed: checks.filter((c) => c.cb.checked).map((c) => c.p.name) });
          toast(`「${it.name}」をライブラリに登録しました`, "ok");
        },
      },
      { label: "キャンセル" },
    ],
  });
}

export async function openUserLibrary(app: App) {
  let items = await listItems();
  let sel: LibItem | null = null;
  const search = h("input", { class: "field-input ulib-search", placeholder: "名前・分類・タグで検索" }) as HTMLInputElement;
  const kindSel = h("select", { class: "field-input ulib-filter" }, h("option", { value: "" }, "すべて"), ...(["part", "template", "block"] as LibKind[]).map((k) => h("option", { value: k }, KIND_LABEL[k]))) as HTMLSelectElement;
  const grid = h("div", { class: "ulib-grid" });
  const detail = h("div", { class: "ulib-detail" });
  const where = h("div", { class: "muted ulib-where" });
  void storageLabel().then((s) => (where.textContent = `保存先: ${s}`));
  const inputs = new Map<string, HTMLInputElement>();
  const renderDetail = () => {
    detail.innerHTML = "";
    inputs.clear();
    if (!sel) return void detail.appendChild(h("div", { class: "muted" }, "項目を選ぶとパラメータを変えて配置できます。"));
    const it = sel;
    const vals = evaluateParams(structuredClone(it.doc.format === "3dcad-part" ? it.doc.params : it.doc.params.concat(it.doc.parts.flatMap((p) => p.doc?.params ?? []))));
    detail.appendChild(h("h4", {}, it.name));
    detail.appendChild(h("div", { class: "muted" }, `${KIND_LABEL[it.kind]} / ${it.category}${it.tags.length ? " / " + it.tags.join(", ") : ""}`));
    for (const e of it.exposed) {
      const inp = h("input", { class: "field-input", value: e.expr, "data-ov": e.name }) as HTMLInputElement;
      inputs.set(e.name, inp);
      detail.appendChild(h("label", { class: "field" }, h("span", { class: "field-label", title: e.comment ?? "" }, e.name), h("span", { class: "field-ctl" }, inp, h("small", { class: "muted" }, ` (${formatNumber(vals.get(e.name) ?? NaN)})`))));
    }
    const where = it.kind === "template" ? "新しいパーツとして開く" : app.env === "assembly" ? (it.kind === "block" ? "サブアセンブリとして配置" : "コンポーネントとして配置") : "派生ボディとして挿入";
    detail.appendChild(
      h(
        "div",
        { class: "drive-btns" },
        h("button", {
          class: "btn primary ulib-place",
          onClick: async () => {
            const ov = Object.fromEntries([...inputs].map(([k, i]) => [k, i.value.trim() === it.exposed.find((e) => e.name === k)?.expr ? "" : i.value]));
            try {
              await placeItem(app, it, ov);
              toast(`「${it.name}」を配置しました`, "ok");
            } catch (e) {
              toast(`配置できませんでした: ${(e as Error).message}`, "error");
            }
          },
        }, iconEl("plus"), where),
        h("button", {
          class: "btn",
          onClick: async () => {
            await deleteItem(it.id);
            items = items.filter((x) => x !== it);
            sel = null;
            render();
          },
        }, iconEl("trash"), "削除"),
      ),
    );
  };
  const render = () => {
    grid.innerHTML = "";
    const shown = items.filter((it) => matches(it, search.value, kindSel.value as LibKind | ""));
    if (!shown.length) grid.appendChild(h("div", { class: "muted" }, items.length ? "該当する項目がありません" : "まだ登録がありません。「現在のドキュメントを登録」で追加します。"));
    for (const it of shown)
      grid.appendChild(
        h(
          "button",
          { class: "ulib-card" + (it === sel ? " on" : ""), "data-item": it.name, onClick: () => ((sel = it), render()) },
          it.thumbnail ? h("img", { src: it.thumbnail, alt: "" }) : h("span", { class: "ulib-noimg" }, iconEl(it.kind === "block" ? "assembly" : "part")),
          h("b", {}, it.name),
          h("small", {}, KIND_LABEL[it.kind]),
        ),
      );
    renderDetail();
  };
  search.addEventListener("input", render);
  kindSel.addEventListener("change", render);
  render();
  modal({
    title: "設計ライブラリ",
    icon: "library",
    width: 820,
    resizable: true,
    body: h(
      "div",
      { class: "ulib-dlg" },
      h("div", { class: "drive-btns" }, search, kindSel),
      h("div", { class: "ulib-main" }, grid, detail),
      h(
        "div",
        { class: "drive-btns" },
        h("button", { class: "btn", onClick: () => openRegister(app) }, iconEl("save"), "現在のドキュメントを登録"),
        h("button", { class: "btn", onClick: async () => ((items = await listItems()), render()) }, iconEl("search"), "再読み込み"),
        h("button", { class: "btn", onClick: () => download("ライブラリ.3dclib", packLibrary(items), "application/json") }, iconEl("export"), "パック書き出し"),
        h("button", {
          class: "btn",
          onClick: async () => {
            const f = await pickFile(".3dclib,.json");
            if (!f) return;
            try {
              const got = readPack(await f.text());
              for (const it of got) await saveItem(it);
              items = await listItems();
              render();
              toast(`${got.length} 項目を読み込みました`, "ok");
            } catch (e) {
              toast(`読み込めませんでした: ${(e as Error).message}`, "error");
            }
          },
        }, iconEl("import"), "パック読み込み"),
      ),
      where,
    ),
    buttons: [{ label: "閉じる" }],
  });
}
