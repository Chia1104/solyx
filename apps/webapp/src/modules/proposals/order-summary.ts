import type { TFunction } from "i18next";

import { OrderType } from "@solyx/core/order";
import type { OrderRequest } from "@solyx/core/order";

/** An order as one line: its side, shares and limit, which reads in full unless `formatPrice` says how, or the market. */
export const orderSummary = (
  t: TFunction,
  order: OrderRequest,
  formatPrice: (price: number) => string = String
) =>
  t("proposals.summary", {
    side: t(`side.${order.side}`),
    quantity: order.quantity,
    price:
      order.type === OrderType.Limit
        ? formatPrice(order.limitPrice)
        : t("proposals.market-price"),
  });
