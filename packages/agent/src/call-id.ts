import { createHash } from "node:crypto";

import type { ToolContext } from "@chia1104/motoko-core";

/**
 * The id of what a call makes, the same each time the call runs, so one the app's exit cut off
 * finds what it made.
 */
export const idOfCall = ({ requestId }: Pick<ToolContext, "requestId">) =>
  createHash("sha256").update(requestId).digest("hex").slice(0, 32);
