import * as R from "replicad";

/**
 * Compound of shapes that leaves the inputs alive.
 * replicad's makeCompound deletes every input wrapper, which broke later use of
 * live bodies (e.g. "This object has been deleted" after an STL export).
 */
export function compoundOf<T = R.AnyShape>(shapes: readonly { wrapped: unknown }[]): T {
  const oc = R.getOC() as unknown as {
    TopoDS_Builder: new () => { MakeCompound(c: unknown): void; Add(c: unknown, s: unknown): void; delete(): void };
    TopoDS_Compound: new () => unknown;
  };
  const builder = new oc.TopoDS_Builder();
  const compound = new oc.TopoDS_Compound();
  builder.MakeCompound(compound);
  for (const s of shapes) builder.Add(compound, s.wrapped);
  builder.delete();
  return R.cast(compound as never) as unknown as T;
}
