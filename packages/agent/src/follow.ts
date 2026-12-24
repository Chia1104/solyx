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

/** A conversation's events from `from`: up to its newest commit, or on as it goes with `live`. */
export type EventReader = (
  sessionId: string,
  options: { from: Cursor | undefined; live: boolean; signal: AbortSignal }
) => AsyncIterable<StreamItem>;

// A conversation followed live stops being followed once its events have been this quiet with
// nothing going in it, so the run's end and the naming that follows it in one commit both arrive.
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
  /** Resolves once it has read up to the conversation's newest commit. */
  caughtUp: Promise<void>;
  view: MotokoSessionView;
  /** Whether it reads on past the newest commit, as the conversation goes. */
  live: boolean;
  /** Something was admitted to it, which may come after the commit it reads up to, so it reads on. */
  wanted: boolean;
  /** Starts the quiet over, after which a conversation nothing goes on in stops being followed. */
  quietly(): void;
  quiet?: ReturnType<typeof setTimeout>;
}

/**
 * Follows the conversations something goes on in, each from where it was last left, and tells
 * `listener` every event. A conversation is read up to its newest commit, then followed live only
 * while something goes on in it, keeping where it was left, so an idle one holds nothing in memory.
 */
export function createSessionFollower(
  read: EventReader,
  listener: SessionListener
) {
  const cursors = new Map<string, Cursor>();
  const following = new Map<string, Following>();

  /**
   * Reads a conversation from where it was left until its newest commit, or on as it goes. One read
   * for the first time since the app started is told from its newest run on, since those before it
   * were told as they happened.
   */
  async function pass(sessionId: string, entry: Following) {
    const { live, controller } = entry;
    const known = cursors.has(sessionId);
    let newest: { item: StreamItem; view: MotokoSessionView }[] = [];

    for await (const item of read(sessionId, {
      from: cursors.get(sessionId),
      live,
      signal: controller.signal,
    })) {
      entry.view = applyEvent(entry.view, item.event);
      cursors.set(sessionId, item.cursor);

      if (known) {
        listener(sessionId, item, entry.view);
      } else {
        if (item.event.type === "run:start") newest = [];

        newest.push({ item, view: entry.view });
      }

      if (live) entry.quietly();
    }

    for (const { item, view } of newest) listener(sessionId, item, view);
  }

  function start(sessionId: string, wanted: boolean): Following {
    const current = following.get(sessionId);

    if (current) {
      current.wanted ||= wanted;

      // What was just admitted arrives within the quiet, since it is stored before this is asked.
      if (current.live) current.quietly();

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
      live: false,
      wanted,
      quietly() {
        clearTimeout(entry.quiet);
        entry.quiet = setTimeout(() => {
          if (settled(entry.view)) controller.abort();
        }, QUIET_MS);
      },
    };

    entry.done = (async () => {
      try {
        await pass(sessionId, entry);
        caughtUp();

        if (controller.signal.aborted) return;

        if (settled(entry.view) && !entry.wanted) return;

        entry.live = true;
        entry.quietly();
        await pass(sessionId, entry);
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
      start(sessionId, true);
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
            await start(id, false).caughtUp;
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
