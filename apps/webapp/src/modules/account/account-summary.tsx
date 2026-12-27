import { useQuery } from "@tanstack/react-query";
import { pick } from "es-toolkit";
import { useTranslation } from "react-i18next";

import { currencyOf } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";

import { orpc } from "../../app/rpc.ts";
import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { Section } from "../../components/section.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { PositionsTable } from "./positions-table.tsx";
import { TwdTotal } from "./twd-total.tsx";
import { WorkingOrders } from "./working-orders.tsx";

/** The account's cash, positions and working orders, only `market`'s and its currency's where one is picked. */
export function AccountSummary({ market }: { market: Market | null }) {
  const { t, i18n } = useTranslation();

  const { data, error, refetch } = useQuery({
    ...orpc.account.summary.queryOptions(),
    select: (summary) =>
      market
        ? {
            ...summary,
            cash: pick(summary.cash, [currencyOf(market)]),
            positions: summary.positions.filter(
              ({ instrument }) => instrument.market === market
            ),
          }
        : summary,
  });

  const format = numberFormats(i18n.language);

  return (
    <Section title={t("account.title")}>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : data ? (
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start gap-x-8 gap-y-3 [&>div]:flex-[1_1_15rem]">
            <TwdTotal cash={data.cash} positions={data.positions} />
            <dl className="flex flex-wrap gap-x-8 gap-y-3">
              {Object.entries(data.cash).map(([currency, amount]) => (
                <div key={currency} className="flex flex-col gap-0.5">
                  <dt className="text-xs text-muted">
                    {t("account.cash")} {currency}
                  </dt>
                  <dd className="text-xl font-semibold tabular-nums">
                    {amount === null
                      ? t("account.cash-unknown")
                      : format.price.format(amount)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <PositionsTable positions={data.positions} />
          <WorkingOrders market={market} />
        </div>
      ) : (
        <LoadingState />
      )}
    </Section>
  );
}
