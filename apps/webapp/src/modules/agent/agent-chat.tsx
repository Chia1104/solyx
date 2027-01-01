import type { MotokoSessionView } from "@chia1104/motoko-wire";
import { Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useMatch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ScreenKind } from "@solyx/api/agent";
import type { AgentScreen } from "@solyx/api/agent";
import type { BacktestSetup } from "@solyx/api/backtests";
import { ChartIndicator, offeredIndicators } from "@solyx/api/chart-indicator";
import { ListingTab, shownListingTab } from "@solyx/api/listing-tab";
import { SettingsSection } from "@solyx/api/settings-section";
import { Interval } from "@solyx/core/candles";
import { symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { orpc } from "../../app/rpc.ts";
import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { PanelView, useBacktestStore } from "../backtests/backtest-store.ts";
import { ChartKind } from "../market/chart-kind.ts";
import { useIndicatorStore } from "../market/indicator-store.ts";
import { LowerView } from "../market/lower-view.ts";
import { agentSettingsQuery } from "../settings/settings-query.ts";

import { AgentComposer } from "./agent-composer.tsx";
import { agentSessionsQuery, agentStoreFailedQuery } from "./agent-query.ts";
import { useSessionView } from "./agent-session.ts";
import { AgentThread, EmptyThread } from "./agent-thread.tsx";

// Streaming changes the view every frame, while the composer needs only this. A wrap-up after
// the answer is not a run: a message sent then waits for it.
const isRunning = (view: MotokoSessionView) => view.status !== "idle";

/** A listing's page as the agent is told of it. */
function listingScreen(
  { market, symbol }: SymbolRef,
  {
    tab: picked,
    interval,
    chart,
  }: { tab: ListingTab; interval: Interval; chart: ChartKind },
  {
    enabled,
    adjusted,
    backtest,
  }: {
    enabled: ChartIndicator[];
    adjusted: boolean;
    backtest: BacktestSetup | undefined;
  }
): AgentScreen {
  const tab = shownListingTab(picked, market);

  // The session chart draws the newest session's minute bars and their VWAP, whatever is picked.
  if (chart === ChartKind.Session) {
    return {
      kind: ScreenKind.Listing,
      symbol: { market, symbol },
      tab,
      interval: Interval.OneMinute,
      indicators: [ChartIndicator.Vwap],
      // One session has nothing to make up for.
      adjusted: true,
      backtest,
    };
  }

  const offered = offeredIndicators(market, interval);

  return {
    kind: ScreenKind.Listing,
    symbol: { market, symbol },
    tab,
    interval,
    // An indicator the chart cannot draw on this interval stays switched on but is not shown.
    indicators: enabled.filter((indicator) => offered.includes(indicator)),
    adjusted,
    backtest,
  };
}

/** The listing's page the window shows, if it shows one. */
function useListingScreen(): AgentScreen | null {
  const listing = useMatch({
    from: "/symbol/$market/$symbol",
    shouldThrow: false,
  });

  const enabled = useIndicatorStore((state) => state.enabled);
  const adjusted = useIndicatorStore((state) => state.adjusted);

  // The single run the backtest panel under the chart shows, which the agent can run as it ran.
  const backtest = useBacktestStore((state) => {
    const shown = listing && state.listings[symbolKey(listing.params)];

    return listing &&
      shownListingTab(listing.search.tab, listing.params.market) ===
        ListingTab.Chart &&
      listing.search.view === LowerView.Backtest &&
      shown?.view === PanelView.Run
      ? shown.run
      : undefined;
  });

  return listing
    ? listingScreen(listing.params, listing.search, {
        enabled,
        adjusted,
        backtest,
      })
    : null;
}

/** What the window shows, which the agent is told about with each message. */
function useScreen(): AgentScreen | null {
  const listing = useListingScreen();
  const overview = useMatch({ from: "/", shouldThrow: false });
  const account = useMatch({ from: "/account", shouldThrow: false });
  const research = useMatch({ from: "/research", shouldThrow: false });
  const settings = useMatch({ from: "/settings", shouldThrow: false });
  const strategies = useMatch({ from: "/strategies", shouldThrow: false });

  const strategy = useMatch({
    from: "/strategies/$name",
    shouldThrow: false,
  });

  if (listing) return listing;

  if (overview) {
    return {
      kind: ScreenKind.Overview,
      tab: overview.search.tab,
      market: overview.search.market,
    };
  }

  if (account) return { kind: ScreenKind.Account, ...account.search };

  if (research) return { kind: ScreenKind.Research, ...research.search };

  if (strategy)
    return { kind: ScreenKind.Strategies, name: strategy.params.name };

  if (strategies) return { kind: ScreenKind.Strategies };

  return settings
    ? { kind: ScreenKind.Settings, section: settings.search.section }
    : null;
}

function AgentSetup() {
  const { t } = useTranslation();

  return (
    <div className="flex shrink-0 flex-col items-start gap-2 p-4">
      <p className="text-sm font-medium">{t("agent.setup-title")}</p>
      <p className="text-xs text-muted">{t("agent.setup-description")}</p>
      <Link
        to="/settings"
        search={{ section: SettingsSection.Models }}
        className="text-sm text-accent underline underline-offset-2">
        {t("agent.open-settings")}
      </Link>
    </div>
  );
}

/** Stands where the composer was once the store failed, since nothing is sent until a restart. */
function AgentStoreFailed() {
  const { t } = useTranslation();
  const restart = useMutation(orpc.settings.restart.mutationOptions());

  return (
    <div role="alert" className="flex shrink-0 flex-col items-start gap-2 p-4">
      <p className="text-sm font-medium text-danger">
        {t("agent.store-failed.title")}
      </p>
      <p className="text-xs text-muted">
        {t("agent.store-failed.description")}
      </p>
      <Button
        size="sm"
        variant="secondary"
        isPending={restart.isPending}
        onPress={() => restart.mutate(undefined)}>
        {t("agent.store-failed.restart")}
      </Button>
    </div>
  );
}

/** The conversation's messages, or how reading the conversations goes until which one it is is known. */
function Conversation({ sessionId }: { sessionId: string | null | undefined }) {
  const { error, refetch } = useQuery(agentSessionsQuery());

  if (sessionId === null) return <EmptyThread />;

  if (sessionId !== undefined) {
    return <AgentThread key={sessionId} sessionId={sessionId} />;
  }

  return error ? (
    <div className="p-4">
      <LoadError error={error} onRetry={() => void refetch()} />
    </div>
  ) : (
    <LoadingState />
  );
}

/**
 * The conversation on screen and the box to write in, or setup until the agent can run, or a
 * restart once its store failed. The composer stays mounted while its first message creates a
 * conversation, so nothing being written is lost.
 */
export function AgentChat({
  sessionId,
}: {
  /**
   * `null` is a new conversation. `undefined` is one not known yet, which nothing is written to,
   * since a message would start another conversation instead of carrying it on.
   */
  sessionId: string | null | undefined;
}) {
  const settings = useQuery(agentSettingsQuery());
  const storeFailed = useQuery(agentStoreFailedQuery());

  const running = useSessionView(sessionId ?? null, isRunning);

  const screen = useScreen();

  // Until the settings load, assume they are ready rather than flash the setup notice.
  const ready = settings.data?.ready ?? true;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <Conversation sessionId={sessionId} />
      </div>
      {storeFailed.data ? (
        <AgentStoreFailed />
      ) : !ready ? (
        <AgentSetup />
      ) : sessionId === undefined ? null : (
        <AgentComposer
          sessionId={sessionId}
          running={running}
          screen={screen}
        />
      )}
    </div>
  );
}
