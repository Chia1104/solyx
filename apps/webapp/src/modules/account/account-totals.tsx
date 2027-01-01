import { cn } from "@heroui/react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { Currency, Market, currencyOf } from "@solyx/core/market";
import { positionValue } from "@solyx/core/order";
import type { Position } from "@solyx/core/order";

import { orpc } from "../../app/rpc.ts";
import { Loaded } from "../../components/loaded.tsx";
import { numberFormats } from "../market/number-formats.ts";
import { useDirectionColors } from "../market/price-colors.ts";
import { directionOf } from "../market/quote-figures.tsx";
import { quoteQuery } from "../market/quote-query.ts";

import { TwdTotal } from "./twd-total.tsx";

/** The market whose prices a currency's figures move with, for the colours of their direction. */
const marketOf = (currency: Currency) =>
  Object.values(Market).find((market) => currencyOf(market) === currency) ??
  Market.TW;

/**
 * What a currency's holdings are worth at their last prices against what they cost; `null`
 * until every one of their quotes has loaded, so a sum never leaves one out. The cost and the gain
 * are `null` where the broker does not say what one of them cost, for the same reason.
 */
function useMarked(positions: Position[]) {
  const quotes = useQueries({
    queries: positions.map((position) => quoteQuery(position.instrument)),
  });

  let value = 0;
  let cost: number | null = 0;

  for (const [index, position] of positions.entries()) {
    const last = quotes[index].data?.last;

    if (last === undefined) return null;

    const marked = positionValue(position, last);

    value += marked.value;
    cost = cost === null || marked.cost === null ? null : cost + marked.cost;
  }

  return { value, cost, gain: cost === null ? null : value - cost };
}

/** A currency's unrealized gain, in all and as a share of the cost; a dash until both are known. */
function TotalGain({
  currency,
  marked,
}: {
  currency: Currency;
  marked: ReturnType<typeof useMarked>;
}) {
  const { i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const direction = useDirectionColors(marketOf(currency));

  if (!marked || marked.gain === null) {
    return <span className="text-xl font-semibold text-muted">–</span>;
  }

  const { gain, cost } = marked;
  const tone = directionOf(direction, gain)?.text;

  return (
    <>
      <span className={cn("text-xl font-semibold tabular-nums", tone)}>
        {format.signedAmount.format(gain)}
      </span>
      {cost ? (
        <span className={cn("text-sm tabular-nums", tone)}>
          {format.quotePercentChange.format(gain / cost)}
        </span>
      ) : null}
    </>
  );
}

/** One currency's unrealized gain over its holdings, with what they are worth and cost and the cash beside them. */
function CurrencyTotals({
  currency,
  positions,
  cash,
}: {
  currency: Currency;
  positions: Position[];
  cash: number | null | undefined;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const marked = useMarked(positions);

  const details = [
    ...(positions.length > 0 && marked
      ? [
          `${t("account.market-value")} ${format.amount.format(marked.value)}`,
          `${t("account.cost")} ${
            marked.cost === null
              ? t("account.cost-unknown")
              : format.amount.format(marked.cost)
          }`,
        ]
      : []),
    `${t("account.cash")} ${
      cash === null
        ? t("account.cash-unknown")
        : format.amount.format(cash ?? 0)
    }`,
  ];

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-baseline gap-2">
        <span className="text-xs text-muted">{currency}</span>
        {positions.length === 0 ? null : (
          <TotalGain currency={currency} marked={marked} />
        )}
      </div>
      <p className="text-xs text-muted tabular-nums">{details.join(" · ")}</p>
    </div>
  );
}

/**
 * What the account is worth and has gained on what it holds: each currency's unrealized gain over
 * its cash, and their total in Taiwan dollars, or only `market`'s currency where one is picked.
 */
export function AccountTotals({ market }: { market: Market | null }) {
  const query = useQuery(orpc.account.summary.queryOptions());

  return (
    <Loaded query={query}>
      {({ cash, positions }) => {
        const currencies = Object.values(Currency).filter((currency) =>
          market === null
            ? currency in cash ||
              positions.some(
                ({ instrument }) => currencyOf(instrument.market) === currency
              )
            : currency === currencyOf(market)
        );

        return (
          <div className="flex flex-wrap items-start gap-x-8 gap-y-4 [&>div]:flex-[1_1_14rem]">
            {market === null ? (
              <TwdTotal cash={cash} positions={positions} />
            ) : null}
            {currencies.map((currency) => (
              <CurrencyTotals
                key={currency}
                currency={currency}
                positions={positions.filter(
                  ({ instrument }) => currencyOf(instrument.market) === currency
                )}
                cash={cash[currency]}
              />
            ))}
          </div>
        );
      }}
    </Loaded>
  );
}
