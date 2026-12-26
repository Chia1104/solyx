import { asyncNoop } from "es-toolkit";
import { isHTTPError } from "ky";
import type { Hooks } from "ky";
import type * as z from "zod";

import type { RateLimiter } from "./rate-limit.ts";

/**
 * ky's hooks for requests whose failures name `source`: with the status it answered and the
 * reason `reasonSchema` reads from the answer's body, or else with ky's own message.
 */
export const failuresOf = (
  source: string,
  reasonSchema?: z.ZodType<string>
): Hooks => ({
  beforeError: [
    ({ error }) => {
      // The caller stopped the request, which is no failure of the source's; its message is read-only.
      if (error instanceof DOMException) return error;

      if (!isHTTPError(error)) {
        error.message = `${source}: ${error.message}`;

        return error;
      }

      const reason = reasonSchema?.safeParse(error.data).data;

      error.message = `${source} answered ${error.response.status}${reason ? `: ${reason}` : ""}`;

      return error;
    },
  ],
});

/**
 * ky's hooks for requests that start within `budget`, each try of one counted, since ky's own
 * retries reach the source as any request does. The wait is no part of ky's timeout.
 */
export function withinBudget(budget: RateLimiter): Hooks {
  const start = () => budget(asyncNoop);

  return { beforeRequest: [start], beforeRetry: [start] };
}
