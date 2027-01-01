import type { MotokoEvent } from "@chia1104/motoko-wire";
import { and, asc, eq, gt, sql } from "drizzle-orm";

import { connect } from "./connection.ts";
import { databaseBytes } from "./database-file.ts";
import { externalEvents, externalSessions } from "./external-schema.ts";

type Session = typeof externalSessions.$inferSelect;

/** The conversations external agents run, apart from the app's own agent's, whose file is Motoko's. */
export function openExternal(path: string, migrationsFolder: string) {
  const { client, db } = connect(path, migrationsFolder);

  // A deleted conversation may name what the user holds, so its pages are overwritten.
  client.exec("PRAGMA secure_delete = ON;");

  return {
    store: {
      sessions: () => db.select().from(externalSessions).all(),

      session: (id: string) =>
        db
          .select()
          .from(externalSessions)
          .where(eq(externalSessions.id, id))
          .get(),

      add(session: Session) {
        db.insert(externalSessions).values(session).run();
      },

      change(id: string, change: Partial<Omit<Session, "id">>) {
        db.update(externalSessions)
          .set(change)
          .where(eq(externalSessions.id, id))
          .run();
      },

      /** Removes the conversation with its events. */
      remove(id: string) {
        db.delete(externalSessions).where(eq(externalSessions.id, id)).run();
      },

      /** Keeps an event and answers its place, past every other's. */
      append: (sessionId: string, event: MotokoEvent) =>
        db
          .insert(externalEvents)
          .values({ sessionId, event })
          .returning({ entry: externalEvents.entry })
          .get().entry,

      /** The conversation's events after the place `after`, in order. */
      events: (sessionId: string, after: number) =>
        db
          .select({ entry: externalEvents.entry, event: externalEvents.event })
          .from(externalEvents)
          .where(
            and(
              eq(externalEvents.sessionId, sessionId),
              gt(externalEvents.entry, after)
            )
          )
          .orderBy(asc(externalEvents.entry))
          .all(),

      /** The conversations whose newest run never ended. */
      unended: () =>
        db
          .select({ id: externalSessions.id })
          .from(externalSessions)
          .where(
            sql`(
              SELECT json_extract(event, '$.type') FROM external_events
              WHERE session_id = ${externalSessions.id}
                AND json_extract(event, '$.type') IN ('run:start', 'run:end')
              ORDER BY entry DESC LIMIT 1
            ) = 'run:start'`
          )
          .all()
          .map(({ id }) => id),
    },

    /** The file on disk, with its write-ahead log. */
    bytes: () => databaseBytes(path),
    close: () => client.close(),
  };
}
