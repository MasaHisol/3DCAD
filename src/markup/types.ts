// Markup (review comments) on the 3D model: pins on faces / edges, hand-drawn strokes,
// arrows, revision clouds, dimension remarks and approval stamps, with a status workflow
// (open → resolved → verified) and reply threads. Stored with the document under the
// optional `markup` field (serializeMarkup / loadMarkup, src/markup/model.ts) so it can
// later move into its own `markup/` entry of the archive file format.

import type { Vec3 } from "../core/types";
import type { PmiRef } from "../mbd/pmi";

export type MarkupKind = "pin" | "freehand" | "arrow" | "cloud" | "dimension" | "stamp";
export type MarkupStatus = "open" | "resolved" | "verified";
export type MarkupPriority = "low" | "normal" | "high";
export type StampType = "approve" | "reject";

/** Camera of the view the markup was made in (restored when the item is opened). */
export interface MarkupView {
  target: Vec3;
  /** Quaternion x, y, z, w. */
  quat: [number, number, number, number];
  height: number;
}

/**
 * Where the item points to: a face / edge (followed through the persistent topology names,
 * `offset` = picked point − reference point at capture time), a free 3D point, or nothing
 * (screen-space sketch tied to the saved view only).
 */
export type MarkupAnchor = { type: "ref"; ref: PmiRef; offset: Vec3; point: Vec3 } | { type: "point"; point: Vec3 } | { type: "screen" };

/** Screen-space stroke in normalised viewport coordinates (0..1), drawn in the saved view. */
export interface MarkupStroke {
  points: [number, number][];
}

export interface MarkupStatusChange {
  from: MarkupStatus;
  to: MarkupStatus;
  by: string;
  at: string;
}

export interface MarkupReply {
  id: string;
  author: string;
  at: string;
  text: string;
}

export interface MarkupItem {
  id: string;
  /** Display number (stable, 1, 2, …). */
  no: number;
  kind: MarkupKind;
  anchor: MarkupAnchor;
  view: MarkupView;
  strokes?: MarkupStroke[];
  /** Dimension remark: two model points and the measured distance (mm). */
  dim?: { a: Vec3; b: Vec3; value: number };
  stamp?: StampType;
  author: string;
  created: string;
  updated: string;
  text: string;
  status: MarkupStatus;
  history: MarkupStatusChange[];
  replies: MarkupReply[];
  priority: MarkupPriority;
  /** Set by re-resolution: the face / edge the item was attached to no longer exists. */
  broken?: boolean;
}

/** Serialized form stored in the document (`doc.markup`). */
export interface MarkupFile {
  version: 1;
  items: MarkupItem[];
}

export const KIND_LABELS: Record<MarkupKind, string> = { pin: "ピン", freehand: "手書き", arrow: "矢印", cloud: "雲マーク", dimension: "寸法", stamp: "スタンプ" };
export const STATUS_LABELS: Record<MarkupStatus, string> = { open: "未対応", resolved: "対応済み", verified: "確認済み" };
export const PRIORITY_LABELS: Record<MarkupPriority, string> = { low: "低", normal: "中", high: "高" };
export const STAMP_LABELS: Record<StampType, string> = { approve: "承認", reject: "差戻し" };
