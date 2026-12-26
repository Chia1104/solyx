import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { noop } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";

import { Market } from "@solyx/core/market";

import { sectorsQuery } from "../src/modules/market/quote-query.ts";
import { SectorHeatMap } from "../src/modules/market/sector-heat-map.tsx";

const { sectors } = vi.hoisted(() => ({ sectors: vi.fn() }));

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  return {
    client: {},
    orpc: createTanstackQueryUtils({ market: { sectors } }),
  };
});

// Its palette is read off the page as its module loads.
vi.mock("../src/modules/market/price-colors.ts", () => ({
  useDirectionColors: () => ({}),
}));

vi.mock("../src/components/heat-map.tsx", () => ({
  HeatMap: () => "map drawn",
}));

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false } },
  });

  /** Reads the sectors again and shows what the page then draws, in the catalog's keys. */
  return async () => {
    await queryClient
      .query({ ...sectorsQuery(Market.TW), staleTime: 0 })
      .catch(noop);

    return renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(SectorHeatMap, { market: Market.TW })
      )
    );
  };
}

test("sectors already read stay on the map through a read that fails, which says so", async () => {
  const read = setup();

  sectors.mockResolvedValueOnce([]);

  const drawn = await read();

  expect(drawn).toContain("map drawn");
  expect(drawn).not.toContain("heat-map.sectors.refresh-failed");

  sectors.mockRejectedValueOnce(new Error("Fugle did not answer"));

  const failed = await read();

  expect(failed).toContain("map drawn");
  expect(failed).toContain("heat-map.sectors.refresh-failed");
  expect(failed).not.toContain("common.load-failed");
});

test("sectors whose first read fails show why in the map's place", async () => {
  const read = setup();

  sectors.mockRejectedValueOnce(new Error("Fugle did not answer"));

  const failed = await read();

  expect(failed).toContain("common.load-failed");
  expect(failed).toContain("Fugle did not answer");
});
