import { jobs } from "./core/jobs";
import "./styles.css";
import "./ui/kit/tokens.css";
import { App } from "./app";
import { viewerRequested } from "./ui/viewerMode";
import { rememberPath } from "./app/fileArchive";

// Toolbar-style buttons must not keep keyboard focus after a mouse click,
// otherwise Enter (OK) / Space would re-trigger the last clicked command.
document.addEventListener("mousedown", (e) => {
  const b = (e.target as HTMLElement).closest?.(".rb-btn, .icon-btn, .tg, .rb-tab, .picker, .wc-card, .mk-item, .tb-learn, .ln-coach button");
  if (b) e.preventDefault();
});

// Unexpected errors must not fail silently: show them (rate limited) so the user knows
// an action did not complete, and keep the details in the console for reports.
let lastErr = 0;
const reportError = (msg: string) => {
  if (/ResizeObserver loop|Script error\.?$/.test(msg)) return;
  console.error("unexpected error:", msg);
  if (Date.now() - lastErr < 5000) return;
  lastErr = Date.now();
  void import("./ui/dom").then(({ toast }) => toast(`予期しないエラーが発生しました: ${msg.slice(0, 160)}  (作業内容は自動保存されています)`, "error", 8000));
};
window.addEventListener("error", (e) => reportError(e.message || String(e.error)));
window.addEventListener("unhandledrejection", (e) => reportError((e.reason as Error)?.message ?? String(e.reason)));

const app = new App();
try {
  app.mount(document.getElementById("app")!);
} catch (e) {
  // most likely WebGL is unavailable (GPU disabled / unsupported driver)
  document.getElementById("app")!.innerHTML = `<div class="fatal"><h1>3D 表示を開始できませんでした</h1>
    <p>このコンピュータでは WebGL (3D グラフィックス) を利用できません。グラフィックス ドライバを更新するか、
    ハードウェア アクセラレーションが有効か確認してください。</p><pre>${String((e as Error)?.message ?? e).replace(/</g, "&lt;")}</pre></div>`;
  throw e;
}
// handy for debugging / automation
(window as unknown as { cad: App }).cad = app;
(window as unknown as { jobs: typeof jobs }).jobs = jobs;
// stage 6 parametric / library services (lazy, for automation and the e2e tests)
(window as unknown as { parametric: () => Promise<unknown> }).parametric = () => import("./param/api");
// viewer-only mode: ?viewer=1 (the desktop app adds it when a STEP / STL … was double-clicked)
if (viewerRequested(location.search)) app.viewer.enter();

// Desktop app: files opened from the OS (double-click a .3dcp / .3dca, "open with")
interface DesktopBridge {
  platform: string;
  onOpenFile(cb: (f: { name: string; path?: string; data: string; viewer?: boolean; markup?: string | null }) => void): void;
  onViewerMode?(cb: (on: boolean) => void): void;
}
const desktop = (window as unknown as { desktop?: DesktopBridge }).desktop;
if (desktop) {
  document.documentElement.classList.add("desktop", `os-${desktop.platform}`);
  desktop.onOpenFile(({ name, path, data, viewer, markup }) => {
    if (path) rememberPath(name, path);
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const file = new File([bytes], name);
    // a double-clicked STEP / STL …: view it, unless the user is editing (then import as before)
    const editing = app.store.dirty || app.asm.store.dirty;
    if (app.viewer.active || (viewer && !editing)) {
      if (!app.viewer.active) app.viewer.enter();
      void app.viewer.open(file, markup);
    } else void app.openOrImport(file);
  });
  desktop.onViewerMode?.((on) => app.viewer.toggle(on));
}
