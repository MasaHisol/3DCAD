// U2 user library on the desktop: one JSON file per item in <userData>/library.
const fs = require("node:fs");
const path = require("node:path");

function registerUserLibrary(app, ipcMain) {
  const dir = () => path.join(app.getPath("userData"), "library");
  const file = (id) => {
    if (!/^[A-Za-z0-9_-]+$/.test(String(id))) throw new Error("invalid id");
    return path.join(dir(), `${id}.json`);
  };
  ipcMain.handle("ulib-list", async () => {
    await fs.promises.mkdir(dir(), { recursive: true });
    const names = (await fs.promises.readdir(dir())).filter((n) => n.endsWith(".json"));
    return Promise.all(names.map((n) => fs.promises.readFile(path.join(dir(), n), "utf8")));
  });
  ipcMain.handle("ulib-write", async (_e, { id, json }) => {
    await fs.promises.mkdir(dir(), { recursive: true });
    const tmp = file(id) + ".tmp";
    await fs.promises.writeFile(tmp, json, "utf8");
    await fs.promises.rename(tmp, file(id));
    return true;
  });
  ipcMain.handle("ulib-remove", async (_e, { id }) => {
    await fs.promises.rm(file(id), { force: true });
    return true;
  });
  ipcMain.handle("ulib-folder", () => dir());
}

module.exports = { registerUserLibrary };
