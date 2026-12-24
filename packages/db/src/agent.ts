import { sqliteStore } from "@chia1104/motoko-node";
import { processHost } from "@chia1104/motoko-pi";
import type { MotokoHost } from "@chia1104/motoko-pi";

import { databaseBytes } from "./database-file.ts";

export interface AgentStore {
  /** Where Motoko keeps the agent's one instance, and wakes its sleeping work. */
  host: MotokoHost;
  /** The file on disk, with its write-ahead log. */
  bytes(): number;
}

/**
 * The agent's conversations, in one file Motoko keeps in pi-durable's schema, migrated as it
 * opens. Motoko erases a deleted conversation on the file's own connection, with SQLite's
 * `secure_delete` on, so what it held is overwritten rather than left in free pages.
 */
export function openAgentStore(path: string): AgentStore {
  return {
    host: processHost(sqliteStore({ path: () => path })),
    bytes: () => databaseBytes(path),
  };
}
