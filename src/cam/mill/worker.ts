/// <reference lib="webworker" />
// 3-axis CAM worker: toolpaths, stock simulation and gouge check off the UI thread.
import { runPlan, type MillSetup } from "./plan";

self.onmessage = (e: MessageEvent<{ positions: Float32Array; indices: Uint32Array; setup: MillSetup }>) => {
  try {
    const { positions, indices, setup } = e.data;
    const result = runPlan(positions, indices, setup, (f, text) => self.postMessage({ progress: f, text }));
    self.postMessage({ result }, [result.sim.positions.buffer, result.sim.indices.buffer, result.sim.colors.buffer]);
  } catch (err) {
    self.postMessage({ error: (err as Error).message });
  }
};
