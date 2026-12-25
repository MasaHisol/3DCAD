// Point ids an entity is built on (end points, centre, spline through points).
import type { SkEntity } from "../core/types";

export function entityPointIds(e: SkEntity): string[] {
  switch (e.type) {
    case "point":
      return [e.id];
    case "line":
      return [e.p1, e.p2];
    case "circle":
      return [e.c];
    case "arc":
      return [e.c, e.p1, e.p2];
    case "spline":
      return e.pts;
  }
}
