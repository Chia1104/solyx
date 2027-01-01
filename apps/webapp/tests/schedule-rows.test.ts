import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanstackQuery from "@tanstack/react-query";
import { expect, test, vi } from "vite-plus/test";

import type { CollectionView, ScheduledTaskView } from "@solyx/api/schedules";
import { Locale } from "@solyx/api/settings";
import {
  CollectionJob,
  ScheduleApproval,
  ScheduleKind,
} from "@solyx/core/schedule";

import { CollectionList } from "../src/modules/schedules/collection-settings.tsx";
import {
  collectionsQuery,
  schedulesQuery,
} from "../src/modules/schedules/schedules-query.ts";
import { TaskList } from "../src/modules/schedules/task-list.tsx";

// Every action on a row has failed.
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof TanstackQuery>()),
  useMutation: () => ({
    isPending: false,
    error: new Error("the backend refused it"),
  }),
}));

// The modules reach the window's settings and its port to the backend as they load.
vi.mock("../src/app/clock.ts", () => ({
  currentTimeZone: vi.fn(),
  useClock: () => ({ time: String }),
}));

vi.mock("../src/app/i18n.ts", () => ({ currentLocale: vi.fn() }));

vi.mock("../src/modules/agent/agent-draft.ts", () => ({
  showConversation: vi.fn(),
}));

vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  const call = vi.fn();

  return {
    client: {},
    orpc: createTanstackQueryUtils({
      schedules: { list: call, collections: call },
      themes: { list: call },
    }),
  };
});

const schedule = { kind: ScheduleKind.Interval, everyMinutes: 60 };

const collection: CollectionView = {
  job: CollectionJob.News,
  plan: { enabled: true, schedule, timeZone: "Asia/Taipei" },
  lastAt: null,
  nextAt: null,
};

const task: ScheduledTaskView = {
  id: "task-1",
  name: "Morning round",
  prompt: "Look over the watchlist",
  schedule,
  timeZone: "Asia/Taipei",
  locale: Locale.EnUS,
  approval: ScheduleApproval.Ask,
  maxToolCalls: 150,
  maxRunCost: null,
  enabled: true,
  createdAt: 0,
  updatedAt: 0,
  lastRun: null,
  nextRunAt: null,
  missedAt: null,
  running: false,
};

test("a row says which of its actions failed", () => {
  const queryClient = new QueryClient();

  queryClient.setQueryData(collectionsQuery().queryKey, [collection]);
  queryClient.setQueryData(schedulesQuery().queryKey, [task]);

  const shown = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(CollectionList),
      createElement(TaskList)
    )
  );

  expect(shown).toContain("settings.schedules.collections.change-failed");
  expect(shown).toContain("settings.schedules.collections.collect-failed");
  expect(shown).toContain("settings.schedules.change-failed");
  expect(shown).toContain("settings.schedules.run-failed");
});
