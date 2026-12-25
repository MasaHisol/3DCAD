// Storage of the user library: IndexedDB in the browser, a folder on the desktop
// (Electron: <userData>/library, one JSON file per item, through the preload bridge).
import { idbDelete, idbGet, idbKeys, idbSet } from "../../core/idb";
import type { LibItem } from "./model";

interface DesktopLibrary {
  list(): Promise<string[]>;
  write(id: string, json: string): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  folder(): Promise<string>;
}

const PREFIX = "ulib:";
const desk = (): DesktopLibrary | undefined => (globalThis as { desktop?: { library?: DesktopLibrary } }).desktop?.library;

export async function listItems(): Promise<LibItem[]> {
  const d = desk();
  if (d) return (await d.list()).flatMap((t) => {
    try {
      return [JSON.parse(t) as LibItem];
    } catch {
      return [];
    }
  });
  const keys = await idbKeys(PREFIX);
  const out: LibItem[] = [];
  for (const k of keys) {
    const it = await idbGet<LibItem>(k);
    if (it) out.push(it);
  }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

export async function saveItem(item: LibItem): Promise<void> {
  const d = desk();
  if (d) await d.write(item.id, JSON.stringify(item));
  else await idbSet(PREFIX + item.id, item);
}

export async function deleteItem(id: string): Promise<void> {
  const d = desk();
  if (d) await d.remove(id);
  else await idbDelete(PREFIX + id);
}

/** Where the library lives (shown in the dialog). */
export async function storageLabel(): Promise<string> {
  const d = desk();
  return d ? `フォルダ: ${await d.folder()}` : "このブラウザ (IndexedDB)";
}
