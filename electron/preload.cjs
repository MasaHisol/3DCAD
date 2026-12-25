// Minimal, safe bridge between the desktop shell and the CAD UI.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  platform: process.platform,
  /** Files opened from the OS (double-click, "Open with", drag onto the icon). */
  onOpenFile(cb) {
    ipcRenderer.on("open-file", (_e, f) => cb(f));
    ipcRenderer.send("renderer-ready");
  },
  /** The "表示 › 閲覧モード" menu item (true = viewer mode on). */
  onViewerMode(cb) {
    ipcRenderer.on("viewer-mode", (_e, on) => cb(!!on));
  },
  /** Saves a document atomically (asks for a path when `path` is unknown); resolves to the path or null. */
  saveFile(name, data, path) {
    return ipcRenderer.invoke("save-file", { name, data, path });
  },
  /** Vector PDF of the drawing sheets (HTML with one SVG per page). */
  /** Markup sidecar "<viewed file>.markup.json" written next to the viewed file. */
  saveSidecar(name, json) {
    return ipcRenderer.invoke("save-sidecar", { name, json });
  },
  printPdf(html, w, h, name) {
    return ipcRenderer.invoke("print-pdf", { html, w, h, name });
  },
  /** DWG → DXF through the converter the user chose (ODA File Converter); { ok, data | reason }. */
  convertDwg(name, data) {
    return ipcRenderer.invoke("convert-dwg", { name, data });
  },
  /** Lets the user choose the DWG converter executable (OS file dialog); resolves to its path or null. */
  pickDwgConverter() {
    return ipcRenderer.invoke("pick-dwg-converter");
  },
  /** The configured DWG converter path, or null. */
  dwgConverter() {
    return ipcRenderer.invoke("dwg-converter");
  },
  /** U2 user library folder (<userData>/library): items as JSON text. */
  library: {
    list: () => ipcRenderer.invoke("ulib-list"),
    write: (id, json) => ipcRenderer.invoke("ulib-write", { id, json }),
    remove: (id) => ipcRenderer.invoke("ulib-remove", { id }),
    folder: () => ipcRenderer.invoke("ulib-folder"),
  },
});
