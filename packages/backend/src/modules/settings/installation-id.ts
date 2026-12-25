import { readFileSync } from "node:fs";

import * as z from "zod";

import { writeFileAtomicSync } from "@solyx/utils/server";

/**
 * This installation's id, created on first use and the same ever after; Sign in with ChatGPT
 * names the agent host by it. Synchronous because pi-ai asks for it synchronously.
 */
export function installationId(file: string): () => string {
  let id: string | undefined;

  return () => {
    if (id) return id;

    try {
      id = z.uuid().parse(readFileSync(file, "utf8").trim());
    } catch {
      // Missing or damaged: a new id only means OpenAI sees a new agent host.
      id = crypto.randomUUID();
      writeFileAtomicSync(file, id);
    }

    return id;
  };
}
