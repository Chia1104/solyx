import { MemoryPublisher } from "@orpc/publisher/memory";
import { noop, throttle } from "es-toolkit";

import type { DepthState } from "@solyx/api/market";
import { symbolKey } from "@solyx/core/market";
import type { Market, SymbolRef } from "@solyx/core/market";
import type { Depth } from "@solyx/core/market-data";
import { errorMessage } from "@solyx/utils/error";

import type { Diagnostics } from "../telemetry/diagnostics.ts";

import type { LiveStream } from "./live-stream.ts";

// A busy book changes several times a second; windows hear about it at most four times.
const FLUSH_MS = 250;

/**
 * How often a book the stream cannot take is read instead, through its market's regular session,
 * and how long after a first read that failed the source is asked again.
 */
export const DEPTH_POLL_MS = 5_000;

interface LiveDepthOptions {
  stream: LiveStream;
  /** The source's depth of `symbol` now; `null` where no source covers the market or it keeps no book. */
  read(symbol: SymbolRef): Promise<Depth | null>;
  /** Whether `market` is in its regular session, the only time a book changes enough to read it again. */
  trading(market: Market): Promise<boolean>;
  /** Where failures are logged: a read's leaves the depth last known, and a stream's has the source read instead. */
  diagnostics: Pick<Diagnostics, "recovered">;
}

interface Followed {
  symbol: SymbolRef;
  /** `undefined` until the first read or push, or read that fails. */
  now: DepthState | undefined;
  /** Asks again after a read that failed with no book known yet. */
  retry: ReturnType<typeof setTimeout> | undefined;
  senders: Set<(state: DepthState) => void>;
  /** How often its watch was started, so a start a later one overtook watches nothing. */
  starts: number;
  stop: () => void;
  flush: () => void;
}

/**
 * Keeps the depth of every listing a window follows, one watch per listing, from the live stream
 * where it takes the listing and otherwise read every `DEPTH_POLL_MS` through the regular session.
 */
export function createLiveDepth(options: LiveDepthOptions) {
  const { stream } = options;
  const followed = new Map<string, Followed>();

  const isFollowed = (state: Followed) =>
    followed.get(symbolKey(state.symbol)) === state;

  /** The book last known; `null` where the source keeps none, and `undefined` until it is read. */
  const known = ({ now }: Followed) =>
    now && "depth" in now ? now.depth : undefined;

  function update(state: Followed, depth: Depth | null) {
    const before = known(state);

    // A read that lands after a newer push leaves the push.
    if (depth && before && depth.time < before.time) return;

    clearTimeout(state.retry);
    state.now = { depth };
    state.flush();
  }

  async function read(state: Followed) {
    try {
      update(state, await options.read(state.symbol));
    } catch (error) {
      options.diagnostics.recovered(error, "market.depth", {
        "solyx.listing": symbolKey(state.symbol),
      });

      if (known(state) !== undefined || !isFollowed(state)) return;

      state.now = { error: errorMessage(error) };
      state.flush();
      clearTimeout(state.retry);
      state.retry = setTimeout(() => void read(state), DEPTH_POLL_MS);
    }
  }

  function poll(state: Followed) {
    let wasTrading = false;

    const timer = setInterval(() => {
      void options.trading(state.symbol.market).then((trading) => {
        // The read as the session ends brings in its closing auction. Until a first read answers,
        // the reads that follow a failure stand in for these.
        if ((trading || wasTrading) && known(state) !== undefined) {
          void read(state);
        }

        wasTrading = trading;
      });
    }, DEPTH_POLL_MS);

    return () => clearInterval(timer);
  }

  async function start(state: Followed) {
    state.starts += 1;

    const { starts } = state;

    const opened = await stream.ensure().catch((error) => {
      options.diagnostics.recovered(error, "market.depth.stream", {
        "solyx.listing": symbolKey(state.symbol),
      });

      return undefined;
    });

    // Every window stopped following, or a restart started it over, while the stream opened.
    if (state.starts !== starts || !isFollowed(state)) return;

    // Depth replays nothing as it is subscribed, so the source is read once for where it stands now.
    clearTimeout(state.retry);
    void read(state);

    state.stop =
      opened?.watchDepth(state.symbol, (depth) => update(state, depth)) ??
      poll(state);
  }

  stream.onRestart(async () => {
    await Promise.all(
      [...followed.values()].map((state) => {
        state.stop();

        return start(state);
      })
    );
  });

  return {
    /**
     * `symbol`'s depth as it changes: where it stands first, or why it could not be read while it
     * is read again, then each change, until `signal` aborts or the caller stops reading.
     */
    async *follow(
      symbol: SymbolRef,
      signal?: AbortSignal
    ): AsyncGenerator<DepthState> {
      const key = symbolKey(symbol);
      const pushes = new MemoryPublisher<{ state: DepthState }>();

      const sender = (now: DepthState) => void pushes.publish("state", now);

      // Read from before the watch, whose first push may come at once.
      const pushed = pushes.subscribe("state", { signal });
      let state = followed.get(key);

      if (state) {
        state.senders.add(sender);

        if (state.now) sender(state.now);
      } else {
        const created: Followed = {
          symbol,
          now: undefined,
          retry: undefined,
          senders: new Set([sender]),
          starts: 0,
          stop: noop,
          flush: throttle(() => {
            if (!created.now) return;

            for (const send of created.senders) send(created.now);
          }, FLUSH_MS),
        };

        followed.set(key, created);
        state = created;
        void start(created);
      }

      const following = state;

      try {
        for await (const now of pushed) yield now;
      } finally {
        following.senders.delete(sender);

        if (following.senders.size === 0) {
          following.stop();
          clearTimeout(following.retry);
          followed.delete(key);
        }

        await pushed.return();
      }
    },
  };
}
