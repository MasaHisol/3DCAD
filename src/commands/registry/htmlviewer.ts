// 段階 3「1 ファイル HTML ビューア」: export the model as one offline .html file (src/htmlviewer).
import type { App } from "../../app";
import type { CommandDef } from "./types";

type Hook = { cadHtmlViewer?: unknown };

/** Loads the export module (and publishes the e2e hook window.cadHtmlViewer). */
export const htmlViewerModule = (app: App) =>
  import("../../htmlviewer/exportDialog").then((m) => {
    (window as unknown as Hook).cadHtmlViewer = { export: (o: Parameters<typeof m.exportHtml>[1]) => m.exportHtml(app, o), runtimeSize: m.runtimeSize };
    return m;
  });

export const HTMLVIEWER_COMMANDS: CommandDef[] = [
  {
    id: "export-html",
    label: "HTML ビューア",
    icon: "export",
    tip: "ブラウザだけで見られる 1 ファイルの HTML に書き出します (3D・図面・PMI・マークアップ・測定)。パスワード・有効期限・測定の可否を設定できます。",
    envs: ["part", "assembly"],
    viewer: true,
    undo: "none",
    keywords: ["html", "viewer", "share", "共有", "ビューア", "eDrawings"],
    run: (app) => void htmlViewerModule(app).then((m) => m.openExportHtml(app)),
  },
];
