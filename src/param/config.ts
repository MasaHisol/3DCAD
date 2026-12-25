// Configurations (構成, stage 6): several part numbers / variants in one part file.
// They extend the family table (doc.family, iPart / design table): each row has
// parameter values, the features suppressed in it and its iProperties
// (パーツ番号 …). Applying a row writes all three into the document; a variant
// document per row is used for "export per configuration".
import type { FamilyTable, PartDocument } from "../core/types";

export type ConfigRow = FamilyTable["rows"][number];

export function ensureFamily(doc: PartDocument): FamilyTable {
  const fam = (doc.family ??= { columns: doc.params.filter((p) => p.kind === "user").map((p) => p.name), rows: [], active: 0 });
  if (!fam.rows.length) fam.rows.push({ name: "標準", values: fam.columns.map((c) => doc.params.find((p) => p.name === c)?.expr ?? ""), iprops: { パーツ番号: doc.iprops["パーツ番号"] ?? doc.name } });
  return fam;
}

/** Features whose suppression the configurations control (suppressed in at least one row). */
export function managedFeatures(fam: FamilyTable): Set<string> {
  return new Set(fam.rows.flatMap((r) => r.suppress ?? []));
}

/** Writes configuration `index` (parameter values, suppression, iProperties) into `doc`. */
export function applyConfig(doc: PartDocument, index: number): void {
  const fam = doc.family;
  const row = fam?.rows[index];
  if (!fam || !row) throw new Error(`構成 ${index + 1} がありません`);
  fam.active = index;
  fam.columns.forEach((c, k) => {
    const p = doc.params.find((x) => x.name === c);
    const v = row.values[k]?.trim();
    if (p && v) p.expr = v;
  });
  const managed = managedFeatures(fam);
  const off = new Set(row.suppress ?? []);
  for (const f of doc.features) if (managed.has(f.id)) f.suppressed = off.has(f.id) || undefined;
  for (const [k, v] of Object.entries(row.iprops ?? {})) doc.iprops[k] = v;
  doc.iprops["構成"] = row.name;
}

/** A copy of `doc` with configuration `index` applied (named after the row's part number). */
export function configVariant(doc: PartDocument, index: number): PartDocument {
  const d = structuredClone(doc);
  applyConfig(d, index);
  const pn = d.family!.rows[index].iprops?.["パーツ番号"];
  if (pn) d.name = pn;
  return d;
}

export function configIndex(doc: PartDocument, name: string): number {
  return doc.family?.rows.findIndex((r) => r.name === name) ?? -1;
}

// ------------------------------------------------------------- CSV table ---
const SUP = "抑制:";
const IPR = "iProp:";

/** Design table as CSV: 構成名, parameter columns, "抑制:<feature>" (1 = suppressed), "iProp:<key>". */
export function designTableCsv(doc: PartDocument): string {
  const fam = ensureFamily(doc);
  const feats = doc.features.filter((f) => managedFeatures(fam).has(f.id));
  const keys = [...new Set(fam.rows.flatMap((r) => Object.keys(r.iprops ?? {})))];
  const q = (s: string) => `"${String(s).replace(/"/g, '""')}"`;
  const head = ["構成名", ...fam.columns, ...feats.map((f) => SUP + f.name), ...keys.map((k) => IPR + k)];
  const rows = fam.rows.map((r) => [r.name, ...fam.columns.map((_, i) => r.values[i] ?? ""), ...feats.map((f) => ((r.suppress ?? []).includes(f.id) ? "1" : "")), ...keys.map((k) => r.iprops?.[k] ?? "")]);
  return "﻿" + [head, ...rows].map((r) => r.map(q).join(",")).join("\r\n");
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", inQ = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQ) {
      if (c === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (c === '"') inQ = false;
      else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === "," || c === "\t") row.push(cell), (cell = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      (row = []), (cell = "");
    } else cell += c;
  }
  if (cell || row.length) row.push(cell), rows.push(row);
  return rows.filter((r) => r.some((c) => c.trim()));
}

/** Reads a design table CSV (see designTableCsv) back into a family table for `doc`. */
export function familyFromCsv(doc: PartDocument, text: string): FamilyTable {
  const [head, ...body] = parseCsv(text);
  if (!head || head.length < 1) throw new Error("表が空です");
  const columns: string[] = [], sup: { col: number; id: string }[] = [], ipr: { col: number; key: string }[] = [], par: number[] = [];
  head.forEach((hRaw, i) => {
    const hd = hRaw.trim();
    if (i === 0) return;
    if (hd.startsWith(SUP)) {
      const f = doc.features.find((x) => x.name === hd.slice(SUP.length) || x.id === hd.slice(SUP.length));
      if (!f) throw new Error(`フィーチャ「${hd.slice(SUP.length)}」がありません`);
      sup.push({ col: i, id: f.id });
    } else if (hd.startsWith(IPR)) ipr.push({ col: i, key: hd.slice(IPR.length) });
    else {
      if (!doc.params.some((p) => p.name === hd)) throw new Error(`パラメータ「${hd}」がありません`);
      columns.push(hd);
      par.push(i);
    }
  });
  const yes = (s: string | undefined) => /^(1|yes|true|はい|抑制|x)$/i.test((s ?? "").trim());
  const rows = body.map((r) => ({
    name: r[0]?.trim() || "構成",
    values: par.map((i) => (r[i] ?? "").trim()),
    suppress: sup.filter((s) => yes(r[s.col])).map((s) => s.id),
    iprops: Object.fromEntries(ipr.filter((x) => (r[x.col] ?? "").trim()).map((x) => [x.key, r[x.col].trim()])),
  }));
  return { columns, rows, active: 0 };
}
