// 段階 8 カスタマイズ: user ribbon layout (hidden commands, order within a panel, "マイタブ").
import type { LayoutItem, LayoutRef, LayoutTab } from "../commands/registry/types";

export interface RibbonCustom {
  /** Hidden commands as "tabId:commandId". */
  hidden: string[];
  /** Command order per tab (commands listed first, in this order, within their panel). */
  order: Record<string, string[]>;
  /** Commands of the user tab (empty: no tab). */
  myTab: string[];
}

export const MY_TAB_ID = "my";
export const emptyRibbonCustom = (): RibbonCustom => ({ hidden: [], order: {}, myTab: [] });

const refId = (r: LayoutRef) => (typeof r === "string" ? r : r.id);
const itemIds = (it: LayoutItem): string[] => (typeof it === "object" && "stack" in it ? it.stack.map(refId) : [refId(it)]);

/** Every command id of a tab, in layout order. */
export function tabCommandIds(t: LayoutTab): string[] {
  return t.panels.flatMap((p) => p.items.flatMap(itemIds));
}

/** The layout with the customisation applied (hidden removed, panels reordered, user tab added last). */
export function applyRibbonCustom(layout: readonly LayoutTab[], c: RibbonCustom): LayoutTab[] {
  const hidden = new Set(c.hidden);
  const out = layout.map((t): LayoutTab => {
    const ord = c.order[t.id] ?? [];
    const rank = (it: LayoutItem, i: number) => {
      const k = Math.min(...itemIds(it).map((id) => (ord.includes(id) ? ord.indexOf(id) : Infinity)));
      return k === Infinity ? 1e6 + i : k;
    };
    const panels = t.panels
      .map((p) => {
        const items = p.items
          .map((it): LayoutItem | null => {
            if (typeof it === "object" && "stack" in it) {
              const stack = it.stack.filter((r) => !hidden.has(`${t.id}:${refId(r)}`));
              return stack.length ? { stack } : null;
            }
            return hidden.has(`${t.id}:${refId(it)}`) ? null : it;
          })
          .filter((x): x is LayoutItem => x !== null)
          .map((it, i) => ({ it, k: rank(it, i) }))
          .sort((a, b) => a.k - b.k)
          .map((x) => x.it);
        return { ...p, items };
      })
      .filter((p) => p.items.length);
    return { ...t, panels };
  });
  if (c.myTab.length) out.push({ id: MY_TAB_ID, label: "マイタブ", panels: [{ title: "よく使うコマンド", items: [...c.myTab] }] });
  return out;
}

/** Moves a command one place up / down in the tab order (the order list is seeded from the layout). */
export function moveCommand(c: RibbonCustom, t: LayoutTab, id: string, dir: -1 | 1): RibbonCustom {
  const ids = c.order[t.id]?.length ? [...c.order[t.id]] : tabCommandIds(t);
  for (const x of tabCommandIds(t)) if (!ids.includes(x)) ids.push(x);
  const i = ids.indexOf(id), j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return c;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  return { ...c, order: { ...c.order, [t.id]: ids } };
}

export function setHidden(c: RibbonCustom, tabId: string, id: string, hide: boolean): RibbonCustom {
  const k = `${tabId}:${id}`;
  const hidden = c.hidden.filter((x) => x !== k);
  if (hide) hidden.push(k);
  return { ...c, hidden };
}

export function parseRibbonCustom(v: unknown): RibbonCustom {
  const c = emptyRibbonCustom();
  if (!v || typeof v !== "object") return c;
  const o = v as Partial<RibbonCustom>;
  const strs = (a: unknown) => (Array.isArray(a) ? a.filter((x): x is string => typeof x === "string") : []);
  c.hidden = strs(o.hidden);
  c.myTab = strs(o.myTab);
  for (const [k, a] of Object.entries(o.order && typeof o.order === "object" ? o.order : {})) c.order[k] = strs(a);
  return c;
}
