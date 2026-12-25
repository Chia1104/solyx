import { defineMeta, oc } from "@orpc/contract";

const [forDevices, isForDevices] = defineMeta(
  "devices",
  (incoming: boolean) => incoming
);

/**
 * Builds a procedure a paired device may call. A window may call every procedure, a device only
 * those built from this, so one added later reaches devices only once its contract says it should.
 */
export const deviceOc = oc.meta(forDevices(true));

export { isForDevices };
