import { useQueries, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { Currency, Market, currencyOf } from "@solyx/core/market";
import { positionValue } from "@solyx/core/order";
import type { AccountSnapshot, Position } from "@solyx/core/order";

import { orpc } from "../../app/rpc.ts";
import { Figure } from "../../components/figure.tsx";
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

/** One currency's unrealized gain over its holdings, in all and as a share of the cost, over what they are worth and cost; a dash until each is known. */
function UnrealizedGain({
  currency,
  positions,
}: {
  currency: Currency;
  positions: Position[];
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const direction = useDirectionColors(marketOf(currency));
  const marked = useMarked(positions);
  const gain = marked?.gain ?? null;

  return (
    <Figure
      label={t("account.gain-in", { currency })}
      className={
        gain === null ? "text-muted" : directionOf(direction, gain)?.text
      }
      detail={
        marked
          ? [
              `${t("account.market-value")} ${format.amount.format(marked.value)}`,
              `${t("account.cost")} ${
                marked.cost === null
                  ? t("account.cost-unknown")
                  : format.amount.format(marked.cost)
              }`,
            ].join(" · ")
          : null
      }>
      {gain === null ? "–" : format.signedAmount.format(gain)}
      {gain !== null && marked?.cost ? (
        <span className="ml-1.5 text-sm font-medium tracking-normal">
          {format.quotePercentChange.format(gain / marked.cost)}
        </span>
      ) : null}
    </Figure>
  );
}

/** The cash in each of `currencies`, the first one's leading. */
function Cash({
  cash,
  currencies: [first, ...others],
}: {
  cash: AccountSnapshot["cash"];
  currencies: Currency[];
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  const amount = (currency: Currency) => {
    const held = cash[currency];

    return held === null
      ? t("account.cash-unknown")
      : format.amount.format(held ?? 0);
  };

  return (
    <Figure
      label={t("account.cash")}
      detail={others
        .map((currency) => `${amount(currency)} ${currency}`)
        .join(" · ")}>
      {amount(first)}
      <span className="ml-1.5 text-sm font-medium tracking-normal text-muted">
        {first}
      </span>
    </Figure>
  );
}

/**
 * What the account is worth in Taiwan dollars, each currency's unrealized gain and its cash, or
 * only `market`'s currency where one is picked.
 */
export function AccountTotals({ market }: { market: Market | null }) {
  const query = useQuery(orpc.account.summary.queryOptions());

  return (
    <Loaded query={query}>
      {({ cash, positions }) => {
        const heldIn = (currency: Currency) =>
          positions.filter(
            ({ instrument }) => currencyOf(instrument.market) === currency
          );

        const currencies =
          market === null
            ? Object.values(Currency).filter(
                (currency) => currency in cash || heldIn(currency).length > 0
              )
            : [currencyOf(market)];

        return (
          <dl className="flex flex-wrap items-start gap-x-8 gap-y-5 [&>div]:flex-[1_1_13rem]">
            {market === null ? (
              <TwdTotal cash={cash} positions={positions} />
            ) : null}
            {currencies.map((currency) =>
              heldIn(currency).length > 0 ? (
                <UnrealizedGain
                  key={currency}
                  currency={currency}
                  positions={heldIn(currency)}
                />
              ) : null
            )}
            {currencies.length > 0 ? (
              <Cash cash={cash} currencies={currencies} />
            ) : null}
          </dl>
        );
      }}
    </Loaded>
  );
}
