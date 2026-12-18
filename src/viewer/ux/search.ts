// Component / part search of the viewer (段階 3 閲覧 UX): every space-separated word must match
// the component name, part name, part number, description or material (case-insensitive).

export interface SearchItem {
  id: string;
  name: string;
  partName?: string;
  partNo?: string;
  description?: string;
  material?: string;
}

export function searchTokens(q: string): string[] {
  return q.normalize("NFKC").toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesSearch(item: SearchItem, tokens: readonly string[]): boolean {
  if (!tokens.length) return true;
  const hay = [item.name, item.partName, item.partNo, item.description, item.material]
    .filter(Boolean)
    .join("\n")
    .normalize("NFKC")
    .toLowerCase();
  return tokens.every((t) => hay.includes(t));
}

/** Ids of the items matching the query (all when it is empty). */
export function searchItems(items: readonly SearchItem[], query: string): string[] {
  const t = searchTokens(query);
  return items.filter((i) => matchesSearch(i, t)).map((i) => i.id);
}

/** Volume of a closed triangle mesh (divergence theorem); 0 for empty input. */
export function meshVolume(pos: ArrayLike<number>, idx: ArrayLike<number>): number {
  let v = 0;
  for (let i = 0; i + 2 < idx.length; i += 3) {
    const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
    v +=
      pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) -
      pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) +
      pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
  }
  return Math.abs(v / 6);
}
