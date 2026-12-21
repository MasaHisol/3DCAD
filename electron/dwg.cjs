// DWG → DXF through an external converter the user installed and chose (ODA File Converter).
// DWG has no public specification and the free readers are GPL, so the app never parses DWG
// itself. The converter path is chosen in an OS dialog here in the main process and stored in
// userData: the renderer can only ask for a conversion, never name a program to run.
const { app } = require("electron");
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CONFIG = () => path.join(app.getPath("userData"), "dwg-converter.json");

function converterPath() {
  try {
    const p = JSON.parse(fs.readFileSync(CONFIG(), "utf8")).path;
    return typeof p === "string" && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/** ODAFileConverter "in dir" "out dir" <version> <type> <recurse> <audit> "<filter>" */
function runOda(exe, inDir, outDir) {
  return new Promise((resolve, reject) => {
    execFile(exe, [inDir, outDir, "ACAD2018", "DXF", "0", "1", "*.DWG"], { timeout: 180000, windowsHide: true }, (err) => (err ? reject(err) : resolve()));
  });
}

function registerDwgConverter(ipcMain, dialog, BrowserWindow) {
  ipcMain.handle("dwg-converter", () => converterPath());
  ipcMain.handle("pick-dwg-converter", async (e) => {
    const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), {
      title: "DWG 変換ツール (ODAFileConverter) を選択",
      properties: ["openFile"],
      filters: process.platform === "win32" ? [{ name: "実行ファイル", extensions: ["exe"] }] : [],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    await fs.promises.mkdir(path.dirname(CONFIG()), { recursive: true });
    await fs.promises.writeFile(CONFIG(), JSON.stringify({ path: res.filePaths[0] }), "utf8");
    return res.filePaths[0];
  });
  ipcMain.handle("convert-dwg", async (_e, { name, data }) => {
    const exe = converterPath();
    if (!exe) return { ok: false, reason: "no-converter" };
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "3dcad-dwg-"));
    try {
      const inDir = path.join(dir, "in"), outDir = path.join(dir, "out");
      await fs.promises.mkdir(inDir);
      await fs.promises.mkdir(outDir);
      const base = path.basename(String(name)).replace(/[^\w.\-]/g, "_").replace(/\.dwg$/i, "") || "drawing";
      await fs.promises.writeFile(path.join(inDir, `${base}.dwg`), Buffer.from(data));
      await runOda(exe, inDir, outDir);
      const out = (await fs.promises.readdir(outDir)).find((f) => /\.dxf$/i.test(f));
      if (!out) return { ok: false, reason: "failed", message: "変換結果の DXF がありません" };
      return { ok: true, data: new Uint8Array(await fs.promises.readFile(path.join(outDir, out))) };
    } catch (err) {
      return { ok: false, reason: "failed", message: String((err && err.message) || err) };
    } finally {
      fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

module.exports = { registerDwgConverter };
