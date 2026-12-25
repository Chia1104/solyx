import ky from "ky";
import type { KyInstance, Options } from "ky";
import * as z from "zod";

import { failuresOf } from "@solyx/utils/http";

// OpenAI says what went wrong in `error.message`, Ollama in `error`.
const failureSchema = z.union([
  z
    .object({ error: z.object({ message: z.string() }) })
    .transform(({ error }) => error.message),
  z.object({ error: z.string() }).transform(({ error }) => error),
]);

export interface ServerOptions extends Omit<
  Options,
  "prefix" | "hooks" | "headers"
> {
  /** Sent as a bearer token; `undefined` for a server that takes none. */
  apiKey?: string;
}

/** Requests under `prefix`, whose failures name the server's host and the reason it gives. */
export function serverHttp(
  prefix: string,
  { apiKey, ...options }: ServerOptions
): KyInstance {
  const host = new URL(prefix).host;

  return ky.create({
    ...options,
    prefix,
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    hooks: failuresOf(host, failureSchema),
  });
}
