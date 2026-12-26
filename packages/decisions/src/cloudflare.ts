import { omit, trimEnd } from "es-toolkit";
import ky from "ky";
import * as z from "zod";

import { failuresOf } from "@solyx/utils/http";

import { COMMAND_QUESTIONS, createDecisionsModel } from "./system-one.ts";
import type { Ask } from "./system-one.ts";

/** Workers AI serves Clef under unversioned ids: `clef`, and the faster `clef-flash`. */
export const CLOUDFLARE_DEFAULT_MODEL = "clef";

export const CLOUDFLARE_BASE_URL = "https://api.cloudflare.com/client/v4";

// Clef reads the shared question's criteria as a reason to doubt every command, and without them
// tells a script from a standard tool; measured with `scripts/eval-commands.ts`.
const CLEF_COMMAND_QUESTIONS = {
  ...COMMAND_QUESTIONS,
  runs: omit(COMMAND_QUESTIONS.runs, ["criteria"]),
};

// Cloudflare's API wraps a model's answers in `result`, and says what went wrong in `errors`.
const resultSchema = z.object({
  result: z.object({ model: z.string(), answers: z.unknown() }),
});

const failureSchema = z
  .object({ errors: z.array(z.object({ message: z.string() })) })
  .transform(({ errors }) => errors.map(({ message }) => message).join("; "));

// Each try's; a shell command may be waiting for its judgement.
const TIMEOUT_MS = 30_000;

// A 429 that names a longer wait is tried again sooner rather than holding its caller.
const MAX_RETRY_AFTER_MS = 10_000;

export interface CloudflareOptions {
  apiKey: string;
  accountId: string;
  model: string;
  baseURL: string;
  /** @default globalThis.fetch */
  fetch?: typeof globalThis.fetch;
}

// Workers AI has no System One route of its own, and Cloudflare's SDK does not know Clef's
// request or answers, so the request goes to the model's run route.
function cloudflare(options: CloudflareOptions): Ask {
  const url = `${trimEnd(options.baseURL, "/")}/accounts/${encodeURIComponent(options.accountId)}/ai/run/@cf/cloudflare/${encodeURIComponent(options.model)}`;

  const http = ky.create({
    headers: { Authorization: `Bearer ${options.apiKey}` },
    fetch: options.fetch,
    timeout: TIMEOUT_MS,
    // Asking changes nothing at Cloudflare, so a POST is as safe to send again as a GET.
    retry: { methods: ["post"], maxRetryAfter: MAX_RETRY_AFTER_MS },
    hooks: failuresOf("Cloudflare Workers AI", failureSchema),
  });

  return async (request, signal) => {
    const answered = await http
      .post(url, { json: { ...request, model: options.model }, signal })
      .json();

    return resultSchema.parse(answered).result;
  };
}

/** A Clef model on Workers AI, on the user's own token. */
export const createCloudflare = (options: CloudflareOptions) =>
  createDecisionsModel(cloudflare(options), CLEF_COMMAND_QUESTIONS);
