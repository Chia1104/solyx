import type { TFunction } from "i18next";

import { OrderType } from "@solyx/core/order";
import type { OrderRequest } from "@solyx/core/order";

import { numberFormats } from "../market/number-formats.ts";

/** An order as one line: its side, shares and limit or the market. */
export const orderSummary = (
  t: TFunction,
  order: OrderRequest,
  language: string
) =>
  t("proposals.summary", {
    side: t(`side.${order.side}`),
    quantity: order.quantity,
    price:
      order.type === OrderType.Limit
        ? numberFormats(language).price.format(order.limitPrice)
        : t("proposals.market-price"),
  });
