// Cache of computed drawing views (stage 4 #6): key = identity of the source
// geometry (body shapes + placement) + view parameters. A view is projected
// again only when its geometry or its own settings changed; undo / redo, sheet
// switches and detail views that share their parent's projection hit the cache.

import type { ViewGeometry, ViewSpec } from "./protocol";

const ids = new WeakMap<object, number>();
let nextId = 1;

/** Stable id of a geometry object for the life of the object (a rebuilt body gets a new one). */
export function geomId(o: object): number {
  let id = ids.get(o);
  if (!id) ids.set(o, (id = nextId++));
  return id;
}

export class ViewCache {
  private map = new Map<string, ViewGeometry>();
  hits = 0;
  misses = 0;
  constructor(private max = 64) {}

  static key(source: string, spec: ViewSpec): string {
    return `${source}|${JSON.stringify(spec)}`;
  }

  get(key: string): ViewGeometry | undefined {
    const g = this.map.get(key);
    if (g) {
      // most recently used last
      this.map.delete(key);
      this.map.set(key, g);
      this.hits++;
    } else this.misses++;
    return g;
  }

  set(key: string, g: ViewGeometry) {
    this.map.set(key, g);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }

  clear() {
    this.map.clear();
  }

  get size() {
    return this.map.size;
  }
}

/** Views of one request: cached ones are reused, the rest computed once each. */
export function cachedViews(cache: ViewCache, source: string, specs: ViewSpec[], compute: (todo: ViewSpec[]) => ViewGeometry[]): ViewGeometry[] {
  const keys = specs.map((s) => ViewCache.key(source, s));
  const out: (ViewGeometry | undefined)[] = keys.map((k) => cache.get(k));
  const todoKeys = [...new Set(keys.filter((_k, i) => !out[i]))];
  if (todoKeys.length) {
    const res = compute(todoKeys.map((k) => specs[keys.indexOf(k)]));
    todoKeys.forEach((k, i) => cache.set(k, res[i]));
  }
  return keys.map((k, i) => out[i] ?? cache.get(k)!);
}
