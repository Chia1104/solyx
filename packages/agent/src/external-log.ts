import { decodeCursor, encodeCursor } from "@chia1104/motoko-wire";
import type {
  MotokoEvent,
  MotokoEventOf,
  MotokoEventType,
  QueuedInput,
  StreamItem,
} from "@chia1104/motoko-wire";
import { noop } from "es-toolkit";

/** An event as it is kept, by its place among every event kept. */
export interface KeptEvent {
  entry: number;
  event: MotokoEvent;
}

export interface EventStore {
  /** Keeps an event of the conversation and answers its place, past every other's. */
  append(sessionId: string, event: MotokoEvent): number;
  /** The conversation's events after the place `after`, in order. */
  events(sessionId: string, after: number): KeptEvent[];
}

// What a thread is made of. The rest tells only how a run goes on, which the stored events that
// follow it replace.
const KEPT = new Set<MotokoEventType>([
  "run:start",
  "user",
  "assistant:end",
  "tool:start",
  "tool:end",
  "run:end",
]);

/**
 * One conversation's events: each is kept before it is told, and a follower gets what was kept after
 * its cursor, then the reply, calls and messages under way, then what happens.
 */
export function createEventLog(
  sessionId: string,
  store: EventStore,
  onEvent: (event: MotokoEvent) => void
) {
  const followers = new Set<(item: StreamItem) => void>();
  const ends = new Set<() => void>();
  const drafts = new Map<string, MotokoEventOf<"tool:draft">>();

  let entry = store.events(sessionId, 0).at(-1)?.entry ?? 0;
  let reply: { messageId: string; text: string; thinking: string } | undefined;
  let queued: readonly QueuedInput[] = [];

  const at = (place: number, event: MotokoEvent): StreamItem => ({
    event,
    cursor: encodeCursor({ session: sessionId, entry: place }),
  });

  /** Keeps what a follower that joins later must be told of how the run goes on. */
  function note(event: MotokoEvent) {
    switch (event.type) {
      case "assistant:start":
        reply = { messageId: event.messageId, text: "", thinking: "" };
        break;
      case "assistant:delta":
        if (reply) reply[event.channel] += event.delta;

        break;
      case "assistant:end":
        reply = undefined;
        break;
      case "tool:draft":
        drafts.set(event.toolCallId, event);
        break;
      case "tool:start":
        drafts.delete(event.toolCallId);
        break;
      case "queue":
        queued = event.items;
        break;
      case "run:end":
        reply = undefined;
        drafts.clear();
        break;
      default:
    }
  }

  function underWay(): MotokoEvent[] {
    const deltas = (["thinking", "text"] as const).flatMap((channel) =>
      reply?.[channel]
        ? [
            {
              type: "assistant:delta" as const,
              messageId: reply.messageId,
              channel,
              delta: reply[channel],
            },
          ]
        : []
    );

    return [
      ...(reply
        ? [{ type: "assistant:start" as const, messageId: reply.messageId }]
        : []),
      ...deltas,
      ...drafts.values(),
      { type: "queue", items: [...queued] },
    ];
  }

  function backlog(from: string | undefined): StreamItem[] {
    const position = from === undefined ? undefined : decodeCursor(from);

    // A place past the newest is one a restored backup does not hold.
    const resumes = position?.session === sessionId && position.entry <= entry;

    return [
      ...(from !== undefined && !resumes
        ? [at(0, { type: "stream:reset" })]
        : []),
      ...store
        .events(sessionId, resumes ? position.entry : 0)
        .map((kept) => at(kept.entry, kept.event)),
      ...underWay().map((event) => at(entry, event)),
    ];
  }

  return {
    tell(event: MotokoEvent) {
      if (KEPT.has(event.type)) entry = store.append(sessionId, event);

      note(event);

      const item = at(entry, event);

      for (const follower of followers) follower(item);

      onEvent(event);
    },

    async *follow(
      from?: string,
      signal?: AbortSignal
    ): AsyncGenerator<StreamItem> {
      const pending = backlog(from);
      let ended = signal?.aborted === true;
      let wake: () => void = noop;

      const push = (item: StreamItem) => {
        pending.push(item);
        wake();
      };

      const end = () => {
        ended = true;
        wake();
      };

      followers.add(push);
      ends.add(end);
      signal?.addEventListener("abort", end);

      try {
        while (true) {
          yield* pending.splice(0);

          if (pending.length > 0) continue;

          if (ended) return;

          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      } finally {
        followers.delete(push);
        ends.delete(end);
        signal?.removeEventListener("abort", end);
      }
    },

    /** The conversation's events as they stand, those of a run going on included. */
    events: (): MotokoEvent[] => backlog(undefined).map(({ event }) => event),

    /** Ends every follower, as its conversation is deleted or the app quits. */
    close() {
      for (const end of ends) end();
    },
  };
}
