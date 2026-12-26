import { StoredData } from "@solyx/api/storage";
import type { Cache } from "@solyx/db/cache";
import type { NewsData } from "@solyx/db/news";

import type { AgentService } from "../agent/agent-service.ts";
import type { Memories } from "../memory/memories.ts";
import type { Research } from "../research/research.ts";
import type { Watchlist } from "../watchlist/watchlist.ts";

export interface StorageApiOptions {
  cache: Pick<Cache, "usage" | "clear">;
  agent: Pick<AgentService, "sessionsUsage" | "deleteAllSessions">;
  memories: Pick<Memories, "usage" | "clear">;
  news: Pick<NewsData, "usage" | "clear">;
  research: Pick<Research, "usage" | "clear">;
  watchlist: Pick<Watchlist, "list" | "clear">;
  /** Called once the news is cleared, which its database tells nobody of. */
  onNewsCleared: () => void;
}

/** Measures and clears what the app keeps, each kind as a whole. */
export function createStorageApi({
  cache,
  agent,
  memories,
  news,
  research,
  watchlist,
  onNewsCleared,
}: StorageApiOptions) {
  const clear: Record<StoredData, () => Promise<void>> = {
    [StoredData.Candles]: async () => cache.clear(),
    [StoredData.Conversations]: () => agent.deleteAllSessions(),
    [StoredData.Memory]: async () => memories.clear(),
    [StoredData.News]: async () => {
      news.clear();
      onNewsCleared();
    },
    [StoredData.Research]: async () => research.clear(),
    [StoredData.Watchlist]: async () => watchlist.clear(),
  };

  return {
    usage: async () => ({
      candles: cache.usage(),
      conversations: await agent.sessionsUsage(),
      memory: memories.usage(),
      news: news.usage(),
      research: research.usage(),
      watchlist: { listings: watchlist.list().length },
    }),

    clear: (data: StoredData) => clear[data](),
  };
}

export type StorageApi = ReturnType<typeof createStorageApi>;
