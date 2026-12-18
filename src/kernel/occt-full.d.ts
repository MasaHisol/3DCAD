// The full opencascade.js build is loaded through a Vite alias (see vite.config.ts);
// its instance is typed with the package's own declarations.
declare module "occt-full/opencascade.full.js" {
  const init: (module?: { locateFile?: (path: string) => string }) => Promise<import("opencascade.js/dist/opencascade.full").OpenCascadeInstance>;
  export default init;
}
declare module "occt-full/opencascade.full.wasm?url" {
  const url: string;
  export default url;
}
