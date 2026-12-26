import { useEffect, useState } from "react";

import type { DepthState } from "@solyx/api/market";
import { symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type { Depth } from "@solyx/core/market-data";

import { client, forEachEvent } from "../../app/rpc.ts";

import { useSourceChanges } from "./use-source-changes.ts";

/**
 * `symbol`'s depth as the backend pushes it, following nothing while `symbol` is `null`, or why it
 * could not be read; neither until the first push. `depth` is `null` where no source keeps a book
 * for it. Follows again whenever the sources change.
 */
export function useDepth(symbol: SymbolRef | null): {
  depth?: Depth | null;
  error?: string;
} {
  const [pushed, setPushed] = useState<{ key: string; state: DepthState }>();
  const sources = useSourceChanges();
  const market = symbol?.market;
  const code = symbol?.symbol;

  useEffect(() => {
    if (market === undefined || code === undefined) return;

    const stop = new AbortController();
    const { signal } = stop;
    const followed = { market, symbol: code };

    void forEachEvent(
      client.market.depth(followed, { signal }),
      (state) => setPushed({ key: symbolKey(followed), state }),
      signal
    );

    return () => stop.abort();
  }, [market, code, sources]);

  // The listing before's depth stays until this one's first push, so it is not shown for this one.
  return symbol && pushed?.key === symbolKey(symbol) ? pushed.state : {};
}
