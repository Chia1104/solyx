import { createHash } from "node:crypto";

import type { DelegateContext } from "@chia1104/motoko-core";
import type { JsonValue } from "@earendil-works/chord/json";

/**
 * The id of what a delegate's call makes, the same each time the call runs, so one the app's exit
 * cut off finds what it made. `requestId` tells calls of one store apart; the arguments are taken in
 * as well, since a store begun anew counts its conversations from the start again.
 */
export const idOfCall = (
  { requestId }: Pick<DelegateContext, "requestId">,
  args: JsonValue
) =>
  createHash("sha256")
    .update(JSON.stringify([requestId, args]))
    .digest("hex")
    .slice(0, 32);
