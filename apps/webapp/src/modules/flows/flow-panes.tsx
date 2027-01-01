import { Fragment, useMemo } from "react";

import { useQuery } from "@tanstack/react-query";
import { HistogramSeries, LineSeries } from "lightweight-charts";
import { useTranslation } from "react-i18next";

import { ChartIndicator, FLOW_INDICATORS } from "@solyx/api/chart-indicator";
import { candleDate } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { Investor, balanceByBar, netBuyingByBar } from "@solyx/core/flows";
import type { ListingFlows } from "@solyx/core/flows";
import type { IndicatorLine } from "@solyx/core/indicators";
import type { Market, SymbolRef } from "@solyx/core/market";
import { twLots } from "@solyx/core/rules/tw";
import { Series } from "@solyx/trading-chart/series";
import { utcTimestamp } from "@solyx/trading-chart/time-format";

import { LoadErrorLine } from "../../components/load-error.tsx";
import { LINE_COLORS } from "../market/chart-palette.ts";
import {
  LOWER_PANE_SCALE,
  LOWER_PANE_STRETCH,
  lineOptions,
  toHistogram,
  toLine,
} from "../market/chart-series.ts";
import { useIndicatorStore } from "../market/indicator-store.ts";
import { numberFormats } from "../market/number-formats.ts";
import { PaneLegend } from "../market/pane-legend.tsx";

import { listingFlowsQuery } from "./flows-query.ts";

const lots = (shares: number | null) =>
  shares === null ? null : twLots(shares);

/** Two series' values added bar by bar; a bar neither has stays empty. */
const added = (a: (number | null)[], b: (number | null)[]) =>
  a.map((value, index) =>
    value === null && b[index] === null ? null : (value ?? 0) + (b[index] ?? 0)
  );

type FlowIndicator = (typeof FLOW_INDICATORS)[number];

interface FlowPane {
  indicator: FlowIndicator;
  /** Net buying stands as bars about zero, a balance as a line. */
  net: boolean;
  /** Never a price direction's: a bar's side of zero says whether the group bought or sold. */
  color: string;
  values: IndicatorLine;
}

/** Every flow of a listing, bar by bar of `candles`: in lots, and foreigners' holding as a share of the listing. */
function flowPanes(
  { trades, margin, foreign }: ListingFlows,
  market: Market,
  candles: Candle[]
): FlowPane[] {
  const bars = candles.map((candle) => candleDate(market, candle.time));
  const net = (investor: Investor) => netBuyingByBar(trades, investor, bars);

  const balance = (days: { date: string; value: number }[]) =>
    balanceByBar(days, bars);

  return [
    {
      indicator: ChartIndicator.ForeignFlow,
      net: true,
      color: LINE_COLORS.fast,
      values: net(Investor.Foreign).map(lots),
    },
    {
      indicator: ChartIndicator.TrustFlow,
      net: true,
      color: LINE_COLORS.slow,
      values: net(Investor.InvestmentTrust).map(lots),
    },
    {
      // Dealers hedge the warrants they issue on top of trading for themselves; both are what they bought.
      indicator: ChartIndicator.DealerFlow,
      net: true,
      color: LINE_COLORS.dealer,
      values: added(net(Investor.Dealer), net(Investor.DealerHedging)).map(
        lots
      ),
    },
    {
      indicator: ChartIndicator.Margin,
      net: false,
      color: LINE_COLORS.oscillator,
      values: balance(
        margin.map((day) => ({ date: day.date, value: day.margin }))
      ).map(lots),
    },
    {
      indicator: ChartIndicator.Short,
      net: false,
      color: LINE_COLORS.short,
      values: balance(
        margin.map((day) => ({ date: day.date, value: day.short }))
      ).map(lots),
    },
    {
      indicator: ChartIndicator.ForeignHolding,
      net: false,
      color: LINE_COLORS.holding,
      values: balance(
        foreign.map(({ date, ratio }) => ({ date, value: ratio }))
      ),
    },
  ];
}

/**
 * A Taiwan listing's flows under its chart, each enabled one in a pane of its own from `firstPane`
 * on. Nothing is read until one is enabled, and a read that fails says so over the chart.
 */
export function FlowPanes({
  symbol,
  candles,
  firstPane,
}: {
  symbol: SymbolRef;
  candles: Candle[];
  firstPane: number;
}) {
  const { t, i18n } = useTranslation();
  const enabled = useIndicatorStore((state) => state.enabled);

  const drawing = FLOW_INDICATORS.some((indicator) =>
    enabled.includes(indicator)
  );

  const { data, error, refetch } = useQuery({
    ...listingFlowsQuery(symbol),
    enabled: drawing,
  });

  const panes = useMemo(() => {
    if (!data) return [];

    const times = candles.map((candle) => utcTimestamp(candle.time));
    const format = numberFormats(i18n.language);

    return flowPanes(data, symbol.market, candles).map((pane) => {
      const share = pane.indicator === ChartIndicator.ForeignHolding;
      const axis = share ? format.fineShare : format.volume;

      return {
        ...pane,
        legend: share
          ? format.fineShare
          : pane.net
            ? format.signedAmount
            : format.volumeCount,
        data: pane.net
          ? toHistogram(times, pane.values, pane.color, pane.color)
          : toLine(times, pane.values),
        options: {
          ...lineOptions(pane.color),
          priceFormat: {
            type: "custom" as const,
            formatter: (value: number) => axis.format(value),
            minMove: share ? 0.0001 : 1,
          },
        },
      };
    });
  }, [data, candles, symbol.market, i18n.language]);

  if (!drawing) return null;

  return (
    <>
      {error ? (
        // Above the chart's own line of a failed read, which may show at the same time.
        <LoadErrorLine
          message={t("chart.flows-failed", { reason: error.message })}
          onRetry={() => void refetch()}
          className="absolute bottom-20 left-14 z-20 max-w-[calc(100%-8rem)] rounded-lg bg-surface py-1 pr-1 pl-3"
        />
      ) : null}
      {panes
        .filter(({ indicator }) => enabled.includes(indicator))
        .map((shown, index) => (
          <Fragment key={shown.indicator}>
            <Series
              definition={shown.net ? HistogramSeries : LineSeries}
              data={shown.data}
              options={shown.options}
              pane={firstPane + index}
              paneStretch={LOWER_PANE_STRETCH}
              priceScale={LOWER_PANE_SCALE}
            />
            <PaneLegend
              pane={firstPane + index}
              candles={candles}
              title={t(`chart.flow-titles.${shown.indicator}`)}
              lines={[
                {
                  color: shown.color,
                  values: shown.values,
                  format: shown.legend,
                },
              ]}
            />
          </Fragment>
        ))}
    </>
  );
}
