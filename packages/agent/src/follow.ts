import { InvalidCursorError } from "@chia1104/motoko-core";
import { applyEvent, emptySessionView, isBusy } from "@chia1104/motoko-wire";
import type {
  Cursor,
  MotokoSessionView,
  StreamItem,
} from "@chia1104/motoko-wire";
import { noop } from "es-toolkit";

/**
 * A conversation's event as the host hears it, with the view its events fold into since it was
 * last followed, which tells what it waits for now.
 */
export type SessionListener = (
  sessionId: string,
  item: StreamItem,
  view: MotokoSessionView
) => void;

// A conversation with nothing going stops being followed once its events have been this quiet,
// so the run's end and the naming that follows it in the same commit both arrive first.
const QUIET_MS = 250;

/** At most this many conversations are read at once as the app starts. */
const SCAN_CONCURRENCY = 4;

/** Whether nothing goes in the conversation: no run, naming, queued message or compaction. */
const settled = (view: MotokoSessionView) =>
  !isBusy(view) &&
  view.queued === undefined &&
  view.compaction?.status !== "running";

interface Following {
  controller: AbortController;
  done: Promise<void>;
  /** Resolves once its events have gone quiet, caught up with what is stored. */
  caughtUp: Promise<void>;
  view: MotokoSessionView;
  /** Starts the quiet over, after which a conversation nothing goes on in stops being followed. */
  quietly(): void;
  quiet?: ReturnType<typeof setTimeout>;
}

/**
 * Follows the conversations something goes on in, each from where it was last left, and tells
 * `listener` every event. A conversation stops being followed once nothing goes in it, keeping
 * only where it was left, so an idle conversation holds nothing in memory.
 */
export function createSessionFollower(
  read: (
    sessionId: string,
    from: Cursor | undefined,
    signal: AbortSignal
  ) => AsyncIterable<StreamItem>,
  listener: SessionListener
) {
  const cursors = new Map<string, Cursor>();
  const following = new Map<string, Following>();

  /** Follows a conversation from where it was left, or from its start, until nothing goes in it. */
  function start(sessionId: string): Following {
    const current = following.get(sessionId);

    if (current) {
      // What was just admitted arrives within the quiet, since it is stored before this is asked.
      current.quietly();

      return current;
    }

    const controller = new AbortController();
    let caughtUp: () => void = noop;

    const promise = new Promise<void>((resolve) => {
      caughtUp = resolve;
    });

    const entry: Following = {
      controller,
      done: Promise.resolve(),
      caughtUp: promise,
      view: emptySessionView(),
      // Once its events go quiet: caught up, and done following if nothing goes on in it.
      quietly() {
        clearTimeout(entry.quiet);
        entry.quiet = setTimeout(() => {
          caughtUp();

          if (settled(entry.view)) controller.abort();
        }, QUIET_MS);
      },
    };

    entry.done = (async () => {
      entry.quietly();

      try {
        for await (const item of read(
          sessionId,
          cursors.get(sessionId),
          controller.signal
        )) {
          entry.view =
            item.event.type === "stream:reset"
              ? emptySessionView()
              : applyEvent(entry.view, item.event);
          cursors.set(sessionId, item.cursor);
          listener(sessionId, item, entry.view);
          entry.quietly();
        }
      } catch (error) {
        // A cursor storage no longer honours is read again from the conversation's start.
        if (error instanceof InvalidCursorError) cursors.delete(sessionId);
      } finally {
        clearTimeout(entry.quiet);
        caughtUp();
        following.delete(sessionId);
      }
    })();

    following.set(sessionId, entry);

    return entry;
  }

  return {
    /**
     * Follows a conversation something was just admitted to, such as a run a message starts, until
     * it has settled.
     */
    follow: (sessionId: string) => {
      start(sessionId);
    },

    /** Whether something goes on in the conversation, as its followed events say. */
    busy: (sessionId: string) => {
      const view = following.get(sessionId)?.view;

      return view !== undefined && !settled(view);
    },

    /** Reads each conversation, a few at a time, following those something still goes on in. */
    async scan(sessionIds: readonly string[]) {
      const queue = [...sessionIds];

      await Promise.all(
        Array.from({ length: SCAN_CONCURRENCY }, async () => {
          for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
            await start(id).caughtUp;
          }
        })
      );
    },

    /** Stops following a conversation and forgets where it was left, as it is deleted. */
    async forget(sessionId: string) {
      const entry = following.get(sessionId);

      entry?.controller.abort();
      await entry?.done;
      cursors.delete(sessionId);
    },

    /** Stops following every conversation, as the app quits. */
    async close() {
      const all = [...following.values()];

      for (const entry of all) entry.controller.abort();

      await Promise.all(all.map((entry) => entry.done));
    },
  };
}
