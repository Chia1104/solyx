import { expect, test } from "vite-plus/test";

import { Market } from "@solyx/core/market";

import {
  TicketTab,
  useTicketStore,
} from "../src/modules/proposals/ticket-store.ts";

const TSMC = { market: Market.TW, symbol: "2330" };

test("a price picked opens the order it changes, not the exit left open", () => {
  useTicketStore.getState().setTab(TicketTab.Exit);
  useTicketStore.getState().pick(TSMC, 1000);

  expect(useTicketStore.getState()).toMatchObject({
    tab: TicketTab.Order,
    picked: { price: 1000 },
  });
});
