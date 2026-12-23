// R5: the single job indicator (status bar) and the job panel (UI kit) listing
// every running / queued compute job with progress and a cancel button.
import { jobs, type JobInfo, type JobManager } from "../core/jobs";
import { h } from "./dom";
import { panel, type PanelHandle } from "./kit";

const POOL: Record<string, string> = { kernel: "カーネル", analysis: "解析", compute: "計算" };
const PRIO: Record<string, string> = { interactive: "対話", rebuild: "再構築", background: "バックグラウンド" };

/** Status-bar button; returns the element to insert. */
export function jobIndicator(host: HTMLElement, mgr: JobManager = jobs): HTMLElement {
  const label = h("span", { class: "jobs-label" });
  const btn = h("button", { class: "jobs-indicator", title: "実行中の処理 (クリックで一覧・取り消し)", "aria-label": "実行中の処理" }, label);
  let pan: PanelHandle | null = null;
  const list = h("div", { class: "jobs-list" });
  const row = (j: JobInfo) => {
    const pct = j.progress === undefined ? null : Math.round(j.progress * 100);
    const bar = h("div", { class: "jobs-bar" + (pct === null && j.state === "running" ? " indet" : "") }, h("div", { class: "jobs-fill", style: `width:${pct ?? (j.state === "running" ? 100 : 0)}%` }));
    const cancel = h("button", { class: "jobs-cancel", "data-job": String(j.id), title: "取り消し", disabled: !j.cancellable }, "取り消し");
    cancel.addEventListener("click", () => mgr.cancel(j.id));
    return h(
      "div",
      { class: `jobs-row ${j.state}`, "data-job": String(j.id) },
      h("div", { class: "jobs-title" }, j.title, h("span", { class: "jobs-meta" }, ` ${POOL[j.pool] ?? j.pool} · ${PRIO[j.priority]} · ${j.state === "queued" ? "待機中" : "実行中"}${j.memoryMB ? ` · ${j.memoryMB} MB` : ""}`)),
      bar,
      j.text ? h("div", { class: "jobs-text" }, j.text) : null,
      cancel,
    );
  };
  const render = (all: JobInfo[]) => {
    const run = all.filter((j) => j.state === "running").length;
    btn.classList.toggle("busy", all.length > 0);
    label.textContent = all.length ? `処理 ${run} 件${all.length > run ? ` (待機 ${all.length - run})` : ""}` : "処理なし";
    list.replaceChildren(...(all.length ? all.map(row) : [h("div", { class: "jobs-empty" }, "実行中の処理はありません")]));
  };
  mgr.subscribe(render);
  render(mgr.list());
  btn.addEventListener("click", () => {
    if (pan) return pan.close();
    const all = h("button", { class: "jobs-cancel-all" }, "すべて取り消し");
    all.addEventListener("click", () => mgr.cancelAll());
    pan = panel({ id: "jobs-panel", title: "実行中の処理", icon: "play", body: h("div", { class: "jobs-body" }, list, all), host, width: 360, onClose: () => (pan = null) });
  });
  return btn;
}
