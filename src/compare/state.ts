// Whether a comparison is shown (read by the command registry without loading the engine).
let on = false;
export const comparisonOpen = () => on;
export function setComparisonOpen(v: boolean) {
  on = v;
}
