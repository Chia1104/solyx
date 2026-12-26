import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { expect, test } from "vite-plus/test";

import { OrderType, Side } from "@solyx/core/order";

import {
  TicketUnit,
  useOrderTicketSchema,
} from "../src/modules/proposals/ticket-schema.ts";

/** Why the order ticket refuses an order of `type` at `price`, in the catalog's keys. */
function refusals(type: OrderType, price: number) {
  let messages: string[] | undefined;

  function Check() {
    const { error } = useOrderTicketSchema().safeParse({
      side: Side.Buy,
      unit: TicketUnit.Lots,
      quantity: 1,
      type,
      price,
    });

    messages = error?.issues.map(({ message }) => message) ?? [];

    return null;
  }

  renderToStaticMarkup(createElement(Check));

  return messages;
}

test("a market order needs no price, so an emptied one does not hold it back", () => {
  expect(refusals(OrderType.Market, Number.NaN)).toEqual([]);
  expect(refusals(OrderType.Market, 100)).toEqual([]);
  expect(refusals(OrderType.Limit, Number.NaN)).toEqual([
    "order-form.errors.required",
  ]);
});
