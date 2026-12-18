// Component search of the viewer (段階 3 閲覧 UX): the model browser's search box filters the
// tree (as before) and, in the viewer, also selects the matching components in 3D.
import type { App } from "../../app";
import { searchItems, type SearchItem } from "../../viewer/ux/search";

export function assemblySearchItems(app: App): SearchItem[] {
  const parts = new Map(app.asm.doc.parts.map((p) => [p.id, p]));
  return app.asm.doc.components.map((c) => {
    const p = parts.get(c.partId);
    return { id: c.id, name: c.name, partName: p?.name, partNo: p?.doc?.iprops?.["パーツ番号"], description: p?.doc?.iprops?.["説明"], material: p?.doc?.material?.name };
  });
}

/** Selects the components matching `q` (empty: clears the selection); returns how many matched. */
export function searchComponents(app: App, q: string): number {
  if (app.env !== "assembly") return 0;
  const ids = q.trim() ? searchItems(assemblySearchItems(app), q) : [];
  app.asm.select(ids);
  app.status(q.trim() ? `「${q}」に一致: ${ids.length} 個のコンポーネント` : "準備完了");
  return ids.length;
}

/** Focuses the browser's search box (shows the tree first) and wires it to the 3D selection once. */
export function focusSearch(app: App, active: () => boolean) {
  document.documentElement.classList.remove("viewer-no-tree");
  const input = document.querySelector<HTMLInputElement>(".br-search");
  if (!input) return;
  if (!input.dataset.vwSearch) {
    input.dataset.vwSearch = "1";
    let t: ReturnType<typeof setTimeout> | null = null;
    input.addEventListener("input", () => {
      if (!active()) return;
      if (t) clearTimeout(t);
      t = setTimeout(() => searchComponents(app, input.value), 200);
    });
  }
  input.focus();
  input.select();
}
