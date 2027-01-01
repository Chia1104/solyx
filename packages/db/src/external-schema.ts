import type { MotokoEvent } from "@chia1104/motoko-wire";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import type { ExternalAgent } from "@solyx/core/external-agent";

// drizzle-kit generates ../migrations/external from these tables.

/** The conversations external agents run. What their models read, each agent keeps itself. */
export const externalSessions = sqliteTable("external_sessions", {
  id: text().primaryKey(),
  agent: text().$type<ExternalAgent>().notNull(),
  /** The agent's own id for the conversation, once it has one. */
  agentSessionId: text("agent_session_id"),
  model: text().notNull(),
  title: text().notNull(),
  named: integer({ mode: "boolean" }).notNull(),
  contextTokens: integer("context_tokens").notNull(),
  /** Unix milliseconds. */
  createdAt: integer("created_at").notNull(),
  /** Unix milliseconds. */
  updatedAt: integer("updated_at").notNull(),
});

/**
 * What agents keep of conversations removed here, until each has erased its own copy. Its id is the
 * conversation's, whose folder the agent files the copy under.
 */
export const externalCopies = sqliteTable("external_copies", {
  id: text().primaryKey(),
  agent: text().$type<ExternalAgent>().notNull(),
  agentSessionId: text("agent_session_id").notNull(),
});

/**
 * What a conversation's thread is made of, in the order it happened. A place is never given twice,
 * since a window resumes after the last one it read.
 */
export const externalEvents = sqliteTable(
  "external_events",
  {
    entry: integer().primaryKey({ autoIncrement: true }),
    sessionId: text("session_id")
      .notNull()
      .references(() => externalSessions.id, { onDelete: "cascade" }),
    event: text({ mode: "json" }).$type<MotokoEvent>().notNull(),
  },
  (table) => [index("external_events_session").on(table.sessionId, table.entry)]
);
