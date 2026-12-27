import type { ReactNode } from "react";

import { Alert, EmptyState, Skeleton, Spinner } from "@heroui/react";
import { buttonVariants } from "@heroui/styles";
import { CatchBoundary, Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import type { MarketDataSource } from "@solyx/api/settings";
import { SettingsSection } from "@solyx/api/settings-section";
import { Interval } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { ErrorFallback } from "../../components/error-fallback.tsx";
import { FallbackFrame } from "../../components/fallback-frame.tsx";
import { LoadError, LoadErrorLine } from "../../components/load-error.tsx";

import { ChartKind } from "./chart-kind.ts";
import { PriceChart } from "./price-chart.tsx";
import { SessionChart } from "./session-chart.tsx";
import { useCandles } from "./use-candles.ts";
import { useShownCandles } from "./use-shown-candles.ts";
import type { ShownCandles } from "./use-shown-candles.ts";

function SetupRequired({ source }: { source: MarketDataSource }) {
  const { t } = useTranslation();

  return (
    <Alert status="accent">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>
          {t("chart.setup-required", {
            source: t(`settings.market-data.sources.${source}`),
          })}
        </Alert.Title>
      </Alert.Content>
      <Link
        to="/settings"
        search={{ section: SettingsSection.MarketData }}
        className={buttonVariants({ size: "sm", variant: "secondary" })}>
        {t("chart.open-settings")}
      </Link>
    </Alert>
  );
}

/** What a chart shows over the bars it keeps while more load, or once they failed to. */
function LoadOverlay({
  candles,
}: {
  candles: ReturnType<typeof useCandles>["candles"];
}) {
  const { t } = useTranslation();
  const { error, isFetchingNextPage, isPlaceholderData } = candles;

  const retry = () =>
    void (candles.isFetchNextPageError
      ? candles.fetchNextPage()
      : candles.refetch());

  return (
    <>
      {error ? (
        // Clear of the chart's attribution in the corner.
        <LoadErrorLine
          message={t("chart.refresh-failed", { reason: error.message })}
          onRetry={retry}
          className="absolute bottom-8 left-14 z-20 max-w-[calc(100%-8rem)] rounded-lg bg-surface py-1 pr-1 pl-3"
        />
      ) : null}
      {isFetchingNextPage ? (
        <Spinner
          size="sm"
          aria-label={t("chart.loading-older")}
          className="absolute top-1/2 left-2 z-20 -translate-y-1/2"
        />
      ) : null}
      {isPlaceholderData ? (
        // Shows only once loading takes a moment, so bars that arrive at once never flash it.
        <div className="absolute inset-0 z-20 flex animate-[fade-in_150ms_var(--ease-out-quint)_150ms_both] items-center justify-center bg-surface/50">
          <Spinner aria-label={t("common.loading")} />
        </div>
      ) : null}
    </>
  );
}

interface Drawing {
  /** The session's reference price for the session chart, where known. */
  reference: number | null;
  /** What else to draw on the price pane, given the bars the chart shows and the same bars as traded. */
  overlay?: (candles: Candle[], traded: Candle[]) => ReactNode;
  /** Panes to draw below the indicators', given the bars and the first pane free. */
  panes?: (candles: Candle[], firstPane: number) => ReactNode;
}

/** The bars themselves, as the newest session or as candles. */
function Bars({
  data,
  session,
  reference,
  overlay,
  panes,
  onNearOldest,
}: Drawing & {
  data: ShownCandles;
  session: boolean;
  onNearOldest: () => void;
}) {
  const { candles, traded, interval, symbol } = data;

  return session ? (
    <SessionChart
      candles={candles}
      market={symbol.market}
      reference={reference}
      overlay={overlay}
    />
  ) : (
    <PriceChart
      candles={candles}
      market={symbol.market}
      interval={interval}
      onNearOldest={onNearOldest}
      panes={panes && ((firstPane) => panes(candles, firstPane))}>
      {overlay?.(candles, traded)}
    </PriceChart>
  );
}

/**
 * One listing's chart with its load, empty and error states, filling its container; a chart
 * that fails to render leaves the toolbar usable.
 */
export function SymbolChart({
  symbol,
  interval,
  kind,
  adjusted,
  reference,
  overlay,
  panes,
}: Drawing & {
  symbol: SymbolRef;
  interval: Interval;
  /** Bars of `interval`, or the newest session on minute bars. */
  kind: ChartKind;
  /** Whether the bars make up for splits and what went ex. */
  adjusted: boolean;
}) {
  const { t } = useTranslation();
  const session = kind === ChartKind.Session;

  const { settings, source, candles } = useCandles(
    symbol,
    session ? Interval.OneMinute : interval
  );

  const data = useShownCandles(symbol, candles.data, adjusted);

  if (settings.error) {
    return (
      <FallbackFrame>
        <LoadError
          error={settings.error}
          onRetry={() => void settings.refetch()}
        />
      </FallbackFrame>
    );
  }

  // A source missing its settings has no data, so the chart asks for them instead. This is
  // checked before the bars' error, which may predate the change that left the source unready.
  if (source && !source.ready) {
    return (
      <FallbackFrame>
        <SetupRequired source={source.source} />
      </FallbackFrame>
    );
  }

  // Bars already read stay on screen through a later read that fails.
  if (candles.error && !candles.data) {
    return (
      <FallbackFrame>
        <LoadError
          error={candles.error}
          onRetry={() => void candles.refetch()}
        />
      </FallbackFrame>
    );
  }

  const {
    isPlaceholderData,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = candles;

  // Bars standing in for another interval, or a page that failed, ask for nothing more.
  const loadOlder = () => {
    if (
      hasNextPage &&
      !isFetchingNextPage &&
      !isFetchNextPageError &&
      !isPlaceholderData
    ) {
      void candles.fetchNextPage();
    }
  };

  if (!data) return <Skeleton className="size-full rounded-sm" />;

  if (data.candles.length === 0) {
    return (
      <FallbackFrame>
        <EmptyState className="text-center">{t("chart.no-data")}</EmptyState>
      </FallbackFrame>
    );
  }

  // Each listing and interval gets a fresh chart, time scale and error boundary.
  const dataset = `${symbolKey(data.symbol)}:${data.interval}:${kind}`;

  return (
    <div className="relative size-full" aria-busy={isPlaceholderData}>
      <CatchBoundary getResetKey={() => dataset} errorComponent={ErrorFallback}>
        <Bars
          key={dataset}
          data={data}
          session={session}
          reference={reference}
          overlay={overlay}
          panes={panes}
          onNearOldest={loadOlder}
        />
      </CatchBoundary>
      <LoadOverlay candles={candles} />
    </div>
  );
}
