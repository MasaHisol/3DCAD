// Tiny state of the photoreal renderer, imported statically by the command registry (the
// renderer itself loads on demand).
let active = false;
let exporter: (() => Promise<void>) | null = null;

export const photorealActive = () => active;

export function setPhotorealState(on: boolean, exportImage: (() => Promise<void>) | null) {
  active = on;
  exporter = exportImage;
}

/** Exports the path-traced image (high resolution) when the renderer is open. */
export function exportPhotoreal(): Promise<void> | null {
  return active && exporter ? exporter() : null;
}
