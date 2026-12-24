import { useCallback, useSyncExternalStore } from "react";

import {
  HTTP_RECONNECT,
  MotokoError,
  motokoClient,
} from "@chia1104/motoko-client";
import type { MotokoErrorCode, MotokoTransport } from "@chia1104/motoko-client";
import { emptySessionView } from "@chia1104/motoko-wire";
import type { MotokoSessionView } from "@chia1104/motoko-wire";
import { ORPCError } from "@orpc/client";
import { delay, noop } from "es-toolkit";

import { client } from "../../app/rpc.ts";

/** What Motoko calls the refusals the backend answers a follow with. */
const CODES = new Map<string, MotokoErrorCode>([
  ["BAD_REQUEST", "invalid_request"],
  ["UNAUTHORIZED", "forbidden"],
  ["FORBIDDEN", "forbidden"],
  ["NOT_FOUND", "session_not_found"],
]);

/** How long a follow waits before it opens again, `retries` drops in: doubling, with jitter, as Motoko's own transport waits. */
const backoff = (retries: number) =>
  Math.min(HTTP_RECONNECT.maxMs, HTTP_RECONNECT.firstMs * 2 ** retries) *
  (0.5 + Math.random() / 2);

/**
 * Hands `deliver` what was pushed, once per frame. `flush` hands it at once, before the client's
 * cursor is read again or the follow ends, so the client holds every event that came.
 */
function frameBatch<T>(deliver: (item: T) => void) {
  let pending: T[] = [];
  let frame: number | undefined;

  const cancel = () => {
    if (frame !== undefined) cancelAnimationFrame(frame);

    frame = undefined;
  };

  const flush = () => {
    cancel();

    const items = pending;

    pending = [];

    for (const item of items) deliver(item);
  };

  const push = (item: T) => {
    pending.push(item);
    frame ??= requestAnimationFrame(flush);
  };

  return { push, flush, cancel };
}

const FollowOutcome = {
  /** The backend refused the follow, so it is not tried again. */
  Ended: "ended",
  /** The follow was live until it dropped. */
  Dropped: "dropped",
  /** The follow never opened. */
  Unreachable: "unreachable",
} as const;

type FollowOutcome = (typeof FollowOutcome)[keyof typeof FollowOutcome];

/**
 * A conversation's events over `agent.follow`. Deltas arrive many times a second, so a follow
 * hands the client what came once per frame. An error the backend answered, such as for a deleted
 * conversation, ends the follow; any other drop follows again from the client's cursor. Every
 * action is the app's own procedure, so no call goes through here.
 */
const transport: MotokoTransport = {
  call: () =>
    Promise.reject(
      new MotokoError("forbidden", "Conversations act through agent procedures")
    ),

  follow(sessionId, from, listener) {
    const stop = new AbortController();
    const { signal } = stop;
    const batch = frameBatch(listener.event);

    async function open(): Promise<FollowOutcome> {
      let live = false;

      try {
        const stream = await client.agent.follow(
          { id: sessionId, from: from() ?? null },
          { signal }
        );

        live = true;
        listener.live();

        for await (const item of stream) batch.push(item);
      } catch (error) {
        if (error instanceof ORPCError && !signal.aborted) {
          batch.flush();
          listener.ended(
            new MotokoError(CODES.get(error.code) ?? "internal", error.message)
          );

          return FollowOutcome.Ended;
        }
      }

      return live ? FollowOutcome.Dropped : FollowOutcome.Unreachable;
    }

    void (async () => {
      for (let retries = 0; !signal.aborted; retries += 1) {
        const outcome = await open();

        if (outcome === FollowOutcome.Ended || signal.aborted) return;

        batch.flush();

        if (outcome === FollowOutcome.Dropped) {
          retries = 0;
          listener.dropped();
        }

        await delay(backoff(retries), { signal }).catch(noop);
      }
    })();

    return () => {
      stop.abort();
      batch.cancel();
    };
  },
};

/** The window's one Motoko client, which every component following a conversation shares. */
export const motoko = motokoClient(transport);

/** How a compaction the user asked for ended. */
export const CompactionOutcome = {
  Summarized: "summarized",
  /** Every message is recent enough to keep as it is, or the conversation was stopped first. */
  NothingOld: "nothing-old",
  /** The view's `compaction` says why. */
  Failed: "failed",
} as const;

export type CompactionOutcome =
  (typeof CompactionOutcome)[keyof typeof CompactionOutcome];

const summaries = (view: MotokoSessionView) =>
  view.items.filter((item) => item.kind === "compaction").length;

/**
 * Asks for a compaction of a conversation something follows, and resolves once it ended. The
 * backend answers as it admits one, so how it went is read from the view: a summary landed, or none
 * did once the compaction stopped going on.
 */
export function compactSession(
  sessionId: string,
  instructions: string | null
): Promise<CompactionOutcome> {
  const before = summaries(motoko.sessionState(sessionId).view);

  return new Promise((resolve, reject) => {
    let started = false;

    const unfollow = motoko.follow(sessionId, ({ view, status, error }) => {
      if (view.compaction?.status === "running") {
        started = true;

        return;
      }

      if (status === "ended") {
        unfollow();
        reject(error);

        return;
      }

      if (!started) return;

      unfollow();

      if (summaries(view) > before) resolve(CompactionOutcome.Summarized);
      else if (view.compaction?.status === "failed") {
        resolve(CompactionOutcome.Failed);
      } else resolve(CompactionOutcome.NothingOld);
    });

    client.agent.compact({ id: sessionId, instructions }).catch((error) => {
      unfollow();
      reject(error);
    });
  });
}

const NO_SESSION = emptySessionView();

/**
 * What `select` reads of a conversation's view, rendering again only when that changes, so it
 * returns a value or a part of the view rather than a new object. A new conversation (`null`) has
 * an empty view.
 */
export function useSessionView<T>(
  sessionId: string | null,
  select: (view: MotokoSessionView) => T
): T {
  const follow = useCallback(
    (onChange: () => void) =>
      sessionId === null ? noop : motoko.follow(sessionId, onChange),
    [sessionId]
  );

  const read = () =>
    select(
      sessionId === null ? NO_SESSION : motoko.sessionState(sessionId).view
    );

  return useSyncExternalStore(follow, read, read);
}
