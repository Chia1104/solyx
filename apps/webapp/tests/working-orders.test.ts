import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { noop } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";

import { orpc } from "../src/app/rpc.ts";
import { WorkingOrders } from "../src/modules/account/working-orders.tsx";

const { working } = vi.hoisted(() => ({ working: vi.fn() }));

vi.mock("../src/app/device.ts", () => ({ inWindow: true }));

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  return {
    client: {},
    orpc: createTanstackQueryUtils({ account: { working } }),
  };
});

/** What the account page shows of its working orders once the broker has answered, in the catalog's keys. */
async function shown() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, retryOnMount: false, staleTime: Infinity },
    },
  });

  await queryClient.query(orpc.account.working.queryOptions()).catch(noop);

  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: queryClient },
      createElement(WorkingOrders)
    )
  );
}

test("working orders the broker could not say never pass for having none", async () => {
  working.mockResolvedValueOnce([]);
  expect(await shown()).toBe("");

  working.mockRejectedValueOnce(new Error("The broker did not answer"));

  const failed = await shown();

  expect(failed).toContain("account.working-failed");
  expect(failed).toContain("The broker did not answer");
});
