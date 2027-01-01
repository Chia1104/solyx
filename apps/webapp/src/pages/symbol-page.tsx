import { useEffect, useRef } from "react";
import type { ComponentProps, ReactNode, RefObject } from "react";

import { Tabs } from "@heroui/react";
import { CatchBoundary, getRouteApi } from "@tanstack/react-router";
import { clamp } from "es-toolkit";
import { useTranslation } from "react-i18next";

import {
  ListingTab,
  listingTabs,
  shownListingTab,
} from "@solyx/api/listing-tab";
import { Interval, isIntraday } from "@solyx/core/candles";
import { Market, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { isEnumValue } from "@solyx/utils/is";

import {
  BOOK_WIDTH,
  NEWS_HEIGHT,
  useLayoutStore,
} from "../app/layout-store.ts";
import { ColumnHeader } from "../components/column-header.tsx";
import { ErrorFallback } from "../components/error-fallback.tsx";
import {
  PaneSplitter,
  SplitterEdge,
  SplitterOrientation,
} from "../components/pane-splitter.tsx";
import { ViewOptions } from "../components/view-options.tsx";
import { ListingOrdersPanel } from "../modules/account/listing-orders.tsx";
import { ListingPosition } from "../modules/account/listing-position.tsx";
import { BacktestOverlay } from "../modules/backtests/backtest-overlay.tsx";
import { BacktestPanel } from "../modules/backtests/backtest-panel.tsx";
import { ListingDatesPanel } from "../modules/calendar/listing-dates.tsx";
import { FlowPanes } from "../modules/flows/flow-panes.tsx";
import { ListingFlowsPanel } from "../modules/flows/listing-flows.tsx";
import { CompanyView } from "../modules/fundamentals/company-view.tsx";
import { EstimatesView } from "../modules/fundamentals/estimates-view.tsx";
import { FinancialsView } from "../modules/fundamentals/financials-view.tsx";
import { ValuationView } from "../modules/fundamentals/valuation-view.tsx";
import { ChartKind } from "../modules/market/chart-kind.ts";
import { ChartTools } from "../modules/market/chart-tools.tsx";
import { DepthPanel } from "../modules/market/depth-panel.tsx";
import { IndicatorMenu } from "../modules/market/indicator-menu.tsx";
import { useIndicatorStore } from "../modules/market/indicator-store.ts";
import { IntervalSelect } from "../modules/market/interval-select.tsx";
import { LowerView } from "../modules/market/lower-view.ts";
import { SymbolChart } from "../modules/market/symbol-chart.tsx";
import { SymbolQuote } from "../modules/market/symbol-quote.tsx";
import { useDepth } from "../modules/market/use-depth.ts";
import { NewsList } from "../modules/news/news-list.tsx";
import { showTicket } from "../modules/proposals/show-ticket.ts";
import { useTicketStore } from "../modules/proposals/ticket-store.ts";
import { TradeOverlay } from "../modules/proposals/trade-overlay.tsx";
import { ForecastOverlay } from "../modules/research/forecast-overlay.tsx";
import {
  ResearchParts,
  ResearchView,
} from "../modules/research/research-view.tsx";
import { WatchToggle } from "../modules/watchlist/watch-toggle.tsx";

/** A listing's book as its page follows it, or why it could not be read. */
type DepthRead = ReturnType<typeof useDepth>;

const route = getRouteApi("/symbol/$market/$symbol");

const NEWS_PANE_ID = "symbol-news";

const BOOK_RAIL_ID = "symbol-book";

/** Dragging the news up stops before the chart gets shorter than this. */
const CHART_MIN_HEIGHT = 160;

/** Widening the book stops before the chart gets narrower than this. */
const CHART_MIN_WIDTH = 320;

/** The pane under a listing's chart, led by the switch between its views. */
function LowerPanel({
  view,
  symbol,
  heading,
}: {
  view: LowerView;
  symbol: SymbolRef;
  heading: ReactNode;
}) {
  switch (view) {
    case LowerView.News:
      return <NewsList symbol={symbol} heading={heading} />;
    case LowerView.Dates:
      return <ListingDatesPanel symbol={symbol} heading={heading} />;
    case LowerView.Flows:
      return <ListingFlowsPanel symbol={symbol} heading={heading} />;
    case LowerView.Orders:
      return <ListingOrdersPanel symbol={symbol} heading={heading} />;
    case LowerView.Backtest:
      return <BacktestPanel symbol={symbol} heading={heading} />;
  }
}

/** A listing's book, and what the account holds of it, beside its chart. */
function BookRail({
  symbol,
  depth,
  error,
  row,
}: DepthRead & {
  symbol: SymbolRef;
  /** The row the chart and the rail share, which bounds how wide the rail gets. */
  row: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const book = useRef<HTMLElement>(null);
  const bookWidth = useLayoutStore((state) => state.bookWidth);
  const setBookWidth = useLayoutStore((state) => state.setBookWidth);
  const pickPrice = useTicketStore((state) => state.pick);

  const pick = (price: number) => {
    pickPrice(symbol, price);
    showTicket();
  };

  return (
    <aside
      ref={book}
      id={BOOK_RAIL_ID}
      aria-label={t(`depth.book.${symbol.market}`)}
      className="relative max-w-[calc(100%-20rem)] shrink-0 @max-[34rem]/main:h-2/5 @max-[34rem]/main:w-full! @max-[34rem]/main:max-w-none"
      style={{ width: bookWidth }}>
      <PaneSplitter
        className="-left-1 @max-[34rem]/main:hidden"
        edge={SplitterEdge.End}
        label={t("depth.resize")}
        controls={BOOK_RAIL_ID}
        size={bookWidth}
        min={BOOK_WIDTH.min}
        maxSize={() =>
          clamp(
            (row.current?.clientWidth ?? window.innerWidth) - CHART_MIN_WIDTH,
            BOOK_WIDTH.min,
            BOOK_WIDTH.max
          )
        }
        onPreview={(next) => {
          if (book.current) book.current.style.width = `${next}px`;
        }}
        onCommit={setBookWidth}
        onReset={() => setBookWidth(BOOK_WIDTH.default)}
      />
      <div className="flex h-full flex-col gap-4 overflow-y-auto border-l border-separator p-4 @max-[34rem]/main:border-t @max-[34rem]/main:border-l-0">
        <CatchBoundary
          getResetKey={() => symbolKey(symbol)}
          errorComponent={ErrorFallback}>
          <DepthPanel
            symbol={symbol}
            depth={depth}
            error={error}
            onPick={pick}
          />
        </CatchBoundary>
        <ListingPosition symbol={symbol} />
      </div>
    </aside>
  );
}

/** The pane under a listing's chart, which its address can open on one of its views. */
function LowerPane({
  symbol,
  column,
}: {
  symbol: SymbolRef;
  /** What the chart and the pane share, which bounds how tall the pane gets. */
  column: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const { view: picked } = route.useSearch();
  const navigate = route.useNavigate();
  const news = useRef<HTMLDivElement>(null);
  const newsHeight = useLayoutStore((state) => state.newsHeight);
  const setNewsHeight = useLayoutStore((state) => state.setNewsHeight);

  // Only Taiwan's exchanges report flows, so a US listing shows the news in their place.
  const flowsShown = symbol.market === Market.TW;

  const lowerView =
    picked === LowerView.Flows && !flowsShown ? LowerView.News : picked;

  const views = [
    { id: LowerView.News, label: t("news.title") },
    { id: LowerView.Dates, label: t("calendar.title") },
    ...(flowsShown ? [{ id: LowerView.Flows, label: t("flows.title") }] : []),
    { id: LowerView.Orders, label: t("account.orders") },
    { id: LowerView.Backtest, label: t("backtests.title") },
  ];

  const selectView = (view: LowerView) =>
    void navigate({
      search: (search) => ({ ...search, view }),
      replace: true,
    });

  const lowerViews = (
    <ViewOptions
      label={t("listing.panes-label")}
      options={views}
      value={lowerView}
      onChange={selectView}
      className="min-w-0 @max-[40rem]/main:compact-options @max-[40rem]/main:max-w-44"
    />
  );

  return (
    <div
      ref={news}
      id={NEWS_PANE_ID}
      className="relative min-h-12"
      style={{ height: newsHeight }}>
      <PaneSplitter
        className="-top-1"
        orientation={SplitterOrientation.Horizontal}
        edge={SplitterEdge.End}
        label={t("news.resize")}
        controls={NEWS_PANE_ID}
        size={newsHeight}
        min={NEWS_HEIGHT.min}
        maxSize={() =>
          Math.max(
            NEWS_HEIGHT.min,
            (column.current?.clientHeight ?? window.innerHeight) -
              CHART_MIN_HEIGHT
          )
        }
        onPreview={(next) => {
          if (news.current) news.current.style.height = `${next}px`;
        }}
        onCommit={setNewsHeight}
        onReset={() => setNewsHeight(NEWS_HEIGHT.default)}
      />
      <div className="h-full overflow-hidden border-t border-separator">
        <LowerPanel view={lowerView} symbol={symbol} heading={lowerViews} />
      </div>
    </div>
  );
}

/**
 * A listing's chart with the book beside it, over the pane that switches between its news,
 * dates ahead, flows, orders and backtests.
 */
function ListingChart({
  symbol,
  depth,
  error,
}: DepthRead & { symbol: SymbolRef }) {
  const { interval, chart } = route.useSearch();
  const session = chart === ChartKind.Session;
  const split = useRef<HTMLDivElement>(null);
  const upper = useRef<HTMLDivElement>(null);
  const tradeRail = useLayoutStore((state) => state.tradeRail);
  const adjusted = useIndicatorStore((state) => state.adjusted);

  // Only Taiwan's exchanges report flows, and a session at a time, so they are drawn on daily bars and longer.
  const flowsDrawn = symbol.market === Market.TW && !isIntraday(interval);

  return (
    <div ref={split} className="flex min-h-0 flex-1 flex-col">
      {/* The book stands beside the chart alone, so the news below runs the page's full width. */}
      <div
        ref={upper}
        className="flex min-h-40 flex-1 @max-[34rem]/main:flex-col">
        <div className="min-h-0 min-w-0 flex-1 p-5 @max-[34rem]/main:p-4">
          <SymbolChart
            symbol={symbol}
            interval={interval}
            kind={chart}
            // One session has nothing to make up for.
            adjusted={adjusted && !session}
            reference={depth?.reference ?? null}
            // A forecast counts sessions, so its paths are drawn on daily bars alone.
            overlay={(candles, traded) => (
              <>
                {!session && interval === Interval.OneDay ? (
                  <ForecastOverlay
                    symbol={symbol}
                    candles={candles}
                    traded={traded}
                  />
                ) : null}
                <TradeOverlay symbol={symbol} candles={candles} />
                {session ? null : (
                  <BacktestOverlay
                    symbol={symbol}
                    interval={interval}
                    candles={candles}
                  />
                )}
              </>
            )}
            panes={
              flowsDrawn
                ? (candles, firstPane) => (
                    <FlowPanes
                      symbol={symbol}
                      candles={candles}
                      firstPane={firstPane}
                    />
                  )
                : undefined
            }
          />
        </div>
        {tradeRail ? (
          <BookRail symbol={symbol} depth={depth} error={error} row={upper} />
        ) : null}
      </div>
      {/* Shrinks before the chart does when the window is too short for both. */}
      <LowerPane symbol={symbol} column={split} />
    </div>
  );
}

/** The interval, indicators and tools of a listing's chart. */
function ChartControls({ symbol }: { symbol: SymbolRef }) {
  const { interval, chart } = route.useSearch();
  const session = chart === ChartKind.Session;
  const navigate = route.useNavigate();

  return (
    <div className="ml-auto flex shrink-0 items-center gap-2">
      <IntervalSelect
        value={interval}
        kind={chart}
        onChange={(next) =>
          void navigate({
            search: (search) => ({
              ...search,
              interval: next.interval,
              chart: next.kind,
            }),
            replace: true,
          })
        }
      />
      {session ? null : (
        <IndicatorMenu market={symbol.market} interval={interval} />
      )}
      <ChartTools
        market={symbol.market}
        session={session}
        bookId={BOOK_RAIL_ID}
      />
    </div>
  );
}

/** A listing's quote over its views, of which only the open one reads its sources. */
export function SymbolPage() {
  const { t } = useTranslation();
  const symbol = route.useParams();
  const { tab: picked, chart, part, revision } = route.useSearch();
  const tab = shownListingTab(picked, symbol.market);
  const navigate = route.useNavigate();
  const tradeRail = useLayoutStore((state) => state.tradeRail);
  const setTicketSymbol = useTicketStore((state) => state.setSymbol);
  const charted = tab === ListingTab.Chart;

  const { depth, error } = useDepth(
    charted && (tradeRail || chart === ChartKind.Session) ? symbol : null
  );

  const { market, symbol: code } = symbol;

  // The order panel trades the listing on screen until the user names another.
  useEffect(() => {
    setTicketSymbol({ market, symbol: code });
  }, [market, code, setTicketSymbol]);

  const selectTab = (next: ListingTab) =>
    void navigate({
      search: (search) => ({ ...search, tab: next }),
      replace: true,
    });

  const showResearch = (shown: ComponentProps<typeof ResearchView>["shown"]) =>
    void navigate({
      // Named even when none, so one left open is closed.
      search: (search) => ({
        ...search,
        part: shown.part,
        revision: shown.revision,
      }),
      replace: true,
    });

  return (
    <Tabs
      selectedKey={tab}
      onSelectionChange={(key) => {
        if (isEnumValue(ListingTab, key)) selectTab(key);
      }}
      className="h-full min-h-0 gap-0">
      <ColumnHeader className="gap-2 px-5 @max-[30rem]/header:px-4">
        <SymbolQuote symbol={symbol} depth={depth} />
        <WatchToggle symbol={symbol} />
      </ColumnHeader>
      <ColumnHeader className="gap-2 px-5 @max-[30rem]/header:flex-wrap @max-[30rem]/header:gap-y-1 @max-[30rem]/header:px-4 @max-[30rem]/header:py-2">
        <ViewOptions
          tabs
          label={t("listing.tabs-label")}
          options={listingTabs(symbol.market).map((id) => ({
            id,
            label: t(`listing.tabs.${id}`),
          }))}
          value={tab}
          onChange={selectTab}
          // The words of the tabs line up with the page's, so the fill of the first starts before them.
          className="-ml-2.5 min-w-0"
        />
        {charted ? <ChartControls symbol={symbol} /> : null}
        {tab === ListingTab.Research ? (
          <ResearchParts part={part} onShow={showResearch} />
        ) : null}
      </ColumnHeader>
      <Tabs.Panel
        id={ListingTab.Chart}
        className="mt-0 flex min-h-0 flex-1 flex-col p-0">
        <ListingChart symbol={symbol} depth={depth} error={error} />
      </Tabs.Panel>
      <Tabs.Panel
        id={ListingTab.Research}
        className="mt-0 flex min-h-0 flex-1 flex-col p-0">
        <CatchBoundary
          getResetKey={() => symbolKey(symbol)}
          errorComponent={ErrorFallback}>
          <ResearchView
            symbol={symbol}
            shown={{ part, revision }}
            onShow={showResearch}
          />
        </CatchBoundary>
      </Tabs.Panel>
      <Tabs.Panel
        id={ListingTab.Financials}
        className="mt-0 flex min-h-0 flex-1 flex-col p-0">
        <CatchBoundary
          getResetKey={() => symbolKey(symbol)}
          errorComponent={ErrorFallback}>
          <FinancialsView symbol={symbol} />
        </CatchBoundary>
      </Tabs.Panel>
      <Tabs.Panel
        id={ListingTab.Valuation}
        className="mt-0 flex min-h-0 flex-1 flex-col p-0">
        <CatchBoundary
          getResetKey={() => symbolKey(symbol)}
          errorComponent={ErrorFallback}>
          <ValuationView symbol={symbol} />
        </CatchBoundary>
      </Tabs.Panel>
      <Tabs.Panel
        id={ListingTab.Estimates}
        className="mt-0 flex min-h-0 flex-1 flex-col p-0">
        <CatchBoundary
          getResetKey={() => symbolKey(symbol)}
          errorComponent={ErrorFallback}>
          <EstimatesView symbol={symbol} />
        </CatchBoundary>
      </Tabs.Panel>
      <Tabs.Panel
        id={ListingTab.Company}
        className="mt-0 flex min-h-0 flex-1 flex-col p-0">
        <CatchBoundary
          getResetKey={() => symbolKey(symbol)}
          errorComponent={ErrorFallback}>
          <CompanyView symbol={symbol} />
        </CatchBoundary>
      </Tabs.Panel>
    </Tabs>
  );
}
