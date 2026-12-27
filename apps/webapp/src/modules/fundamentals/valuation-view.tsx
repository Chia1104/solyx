import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { quarterOf } from "@solyx/core/fundamentals";
import type { EarningsValuation } from "@solyx/core/fundamentals";
import { currencyOf } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { PageColumn } from "../../components/page.tsx";
import { Section } from "../../components/section.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { valuationQuery } from "./fundamentals-query.ts";
import { MultipleChart } from "./multiple-chart.tsx";
import { PeerMultiples } from "./peer-multiples.tsx";

/** The multiple now with what it is worked out from, or why there is none. */
function MultipleNow({
  symbol,
  valuation: { asOf, close, trailingEps, priceToEarnings, periodEnd, range },
}: {
  symbol: SymbolRef;
  valuation: EarningsValuation;
}) {
  const { t, i18n } = useTranslation();
  const { indicator, percent, price } = numberFormats(i18n.language);
  const period = t("fundamentals.trends.quarter", quarterOf(periodEnd));

  if (trailingEps === null) {
    return <p className="text-sm">{t("fundamentals.valuation.eps-missing")}</p>;
  }

  const eps = `${indicator.format(trailingEps)} ${currencyOf(symbol.market)}`;

  if (priceToEarnings === null) {
    return (
      <p className="text-sm">
        {t("fundamentals.valuation.loss", { eps, period })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-1 tabular-nums">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-2xl font-semibold">
          {t("fundamentals.valuation.times", {
            multiple: indicator.format(priceToEarnings),
          })}
        </span>
        {range && range.above !== null ? (
          <span className="text-sm">
            {t("fundamentals.valuation.above", {
              share: percent.format(range.above),
              weeks: range.weeks,
            })}
          </span>
        ) : null}
      </p>
      <p className="text-xs text-muted">
        {t("fundamentals.valuation.basis", {
          date: asOf,
          close: price.format(close),
          eps,
          period,
        })}
      </p>
    </div>
  );
}

function PriceToEarnings({ symbol }: { symbol: SymbolRef }) {
  const { t, i18n } = useTranslation();
  const { indicator } = numberFormats(i18n.language);
  const { data, error, refetch } = useQuery(valuationQuery(symbol));

  if (error) return <LoadError error={error} onRetry={() => void refetch()} />;

  if (data === undefined) return <LoadingState />;

  if (data === null) {
    return (
      <p className="text-sm text-muted">{t("fundamentals.valuation.empty")}</p>
    );
  }

  const { range, weeks } = data;

  return (
    <div className="flex flex-col gap-4">
      <MultipleNow symbol={symbol} valuation={data} />
      {range ? (
        <>
          <MultipleChart weeks={weeks} range={range} />
          <p className="text-xs text-pretty text-muted tabular-nums">
            {t("fundamentals.valuation.extremes", {
              low: indicator.format(range.low.pe),
              lowDate: range.low.date,
              high: indicator.format(range.high.pe),
              highDate: range.high.date,
            })}
            {weeks.some(({ pe }) => pe === null)
              ? ` ${t("fundamentals.valuation.gaps")}`
              : null}
          </p>
        </>
      ) : null}
    </div>
  );
}

/** What a listing trades at against its earnings over the weeks its bars reach, and against its industry. */
export function ValuationView({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();

  return (
    <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
      <PageColumn>
        <Section
          title={t("fundamentals.valuation.title")}
          description={t(
            `fundamentals.valuation.description.${symbol.market}`
          )}>
          <PriceToEarnings symbol={symbol} />
        </Section>
        <PeerMultiples symbol={symbol} />
      </PageColumn>
    </div>
  );
}
