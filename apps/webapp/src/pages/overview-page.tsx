import { useState } from "react";
import type { ReactNode } from "react";

import { Button, Tabs } from "@heroui/react";
import { ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link, getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { OverviewTab, overviewMarket } from "@solyx/api/overview-tab";
import { Market, US_INDEX_FUNDS, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { ROTATION_TRAIL } from "@solyx/core/rotation";
import { TwSector } from "@solyx/core/sectors";
import { isEnumValue } from "@solyx/utils/is";

import { orpc } from "../app/rpc.ts";
import { Icon } from "../components/icon.tsx";
import { LoadingState } from "../components/loading-state.tsx";
import { MarketMenu } from "../components/market-filter.tsx";
import { Page } from "../components/page.tsx";
import { Section } from "../components/section.tsx";
import { ViewOptions } from "../components/view-options.tsx";
import { AccountTotals } from "../modules/account/account-totals.tsx";
import { CALENDAR_DAYS } from "../modules/calendar/calendar-query.ts";
import { UpcomingEvents } from "../modules/calendar/upcoming-events.tsx";
import { MarketFlows } from "../modules/flows/market-flows.tsx";
import { InboxSection } from "../modules/inbox/inbox-section.tsx";
import { FollowedRotation } from "../modules/market/followed-rotation.tsx";
import { IndexFunds } from "../modules/market/index-funds.tsx";
import { useListingSearchStore } from "../modules/market/listing-search-store.ts";
import { QuoteHeatMap } from "../modules/market/quote-heat-map.tsx";
import { SectorFundRotation } from "../modules/market/sector-fund-rotation.tsx";
import { SectorHeatMap } from "../modules/market/sector-heat-map.tsx";
import { SectorMovers } from "../modules/market/sector-movers.tsx";
import { SectorRotation } from "../modules/market/sector-rotation.tsx";
import { UsRates } from "../modules/market/us-rates.tsx";
import { HeadlineList } from "../modules/news/headline-list.tsx";
import { HEADLINE_DAYS } from "../modules/news/news-query.ts";
import { ThemeList } from "../modules/themes/theme-list.tsx";
import { useFollowed } from "../modules/watchlist/use-followed.ts";
import { watchlistQuery } from "../modules/watchlist/watchlist-query.ts";

const route = getRouteApi("/");

/** Whether `symbol` is in `market`, every one where it is `null`. */
const inMarket = (market: Market | null) => (symbol: SymbolRef) =>
  market === null || symbol.market === market;

function FindListing({ message }: { message: string }) {
  const { t } = useTranslation();
  const open = useListingSearchStore((state) => state.open);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="max-w-prose text-sm text-muted">{message}</p>
      <Button variant="secondary" onPress={open}>
        {t("search.trigger")}
      </Button>
    </div>
  );
}

/** Today's moves of what the user holds and watches in `market`; a listing held and watched shows as held. */
function TodaysMoves({ market }: { market: Market | null }) {
  const { t } = useTranslation();
  const account = useQuery(orpc.account.summary.queryOptions());
  const watchlist = useQuery(watchlistQuery());

  const positions = (account.data?.positions ?? []).filter(({ instrument }) =>
    inMarket(market)(instrument)
  );

  const held = new Set(
    positions.map((position) => symbolKey(position.instrument))
  );

  const groups = [
    {
      id: "positions",
      label: t("account.positions"),
      tiles: positions.map((position) => ({
        symbol: position.instrument,
        shares: position.quantity,
      })),
    },
    {
      id: "watchlist",
      label: t("watchlist.title"),
      tiles: (watchlist.data ?? [])
        .filter(inMarket(market))
        .filter((symbol) => !held.has(symbolKey(symbol)))
        .map((symbol) => ({ symbol })),
    },
  ];

  const loaded = account.data !== undefined && watchlist.data !== undefined;
  const empty = groups.every((group) => group.tiles.length === 0);

  return (
    <Section
      title={t("heat-map.title")}
      hint={empty ? undefined : t("heat-map.description")}>
      {loaded && empty ? (
        <FindListing message={t("heat-map.empty")} />
      ) : (
        <QuoteHeatMap groups={groups} />
      )}
    </Section>
  );
}

/** A section about what the user holds and watches in `market`, which asks for some while there are none. */
function FollowedSection({
  market,
  title,
  description,
  hint,
  unfollowed,
  children,
}: {
  market: Market | null;
  title: string;
  description?: string;
  hint?: string;
  /** What it shows while the user holds and watches nothing. */
  unfollowed: string;
  /** What it shows of the listings once there are some. */
  children: (symbols: SymbolRef[]) => ReactNode;
}) {
  const { symbols, pending } = useFollowed(market);

  let body = children(symbols);

  if (pending) {
    body = <LoadingState />;
  } else if (symbols.length === 0) {
    body = <FindListing message={unfollowed} />;
  }

  return (
    <Section
      title={title}
      description={symbols.length ? description : undefined}
      hint={symbols.length ? hint : undefined}>
      {body}
    </Section>
  );
}

/** Taiwan's sector indices, and of the one picked on their map the companies that moved it and its path against the rest. */
function TaiwanSectors() {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<TwSector | null>(null);

  return (
    <>
      <Section
        title={t("heat-map.sectors.title")}
        hint={t("heat-map.sectors.description")}>
        <SectorHeatMap
          market={Market.TW}
          picked={picked}
          onPick={(id) =>
            setPicked(id !== null && isEnumValue(TwSector, id) ? id : null)
          }
        />
      </Section>
      <Section
        title={t("heat-map.movers.title")}
        hint={t("heat-map.movers.description")}>
        <SectorMovers
          sector={picked ?? TwSector.Semiconductors}
          onPick={setPicked}
        />
      </Section>
      <Section
        title={t("heat-map.rotation.title")}
        description={t("heat-map.rotation.description", {
          trail: ROTATION_TRAIL,
        })}
        hint={t("heat-map.rotation.hint")}>
        <SectorRotation picked={picked} />
      </Section>
    </>
  );
}

/**
 * How one market trades: Taiwan's sector indices, the companies that moved them and who traded,
 * or the US's index and sector funds, since the app reads no US flows or movers; and what the
 * user follows in it.
 */
function MarketTab({ market }: { market: Market }) {
  const { t } = useTranslation();

  const followed = (
    <Section
      title={t("heat-map.rotation.followed-title")}
      description={t("heat-map.rotation.followed-description", {
        trail: ROTATION_TRAIL,
      })}>
      <FollowedRotation market={market} />
    </Section>
  );

  if (market === Market.US) {
    return (
      <>
        <Section
          title={t("heat-map.index-funds.title")}
          description={t("heat-map.index-funds.description")}>
          <IndexFunds symbols={US_INDEX_FUNDS} />
        </Section>
        <Section
          title={t("heat-map.rates.title")}
          description={t("heat-map.rates.description")}>
          <UsRates />
        </Section>
        <Section
          title={t("heat-map.us-sectors.title")}
          description={t("heat-map.us-sectors.description")}
          hint={t("heat-map.us-sectors.hint")}>
          <SectorHeatMap market={market} />
        </Section>
        <Section
          title={t("heat-map.rotation.title")}
          description={t("heat-map.us-sectors.rotation-description", {
            trail: ROTATION_TRAIL,
          })}
          hint={t("heat-map.us-sectors.rotation-hint")}>
          <SectorFundRotation market={market} />
        </Section>
        {followed}
      </>
    );
  }

  return (
    <>
      <TaiwanSectors />
      {followed}
      <Section
        title={t("flows.market-title")}
        hint={t("flows.market-description")}>
        <MarketFlows market={market} />
      </Section>
    </>
  );
}

/**
 * What the user holds and watches, a tab for each question asked of it: how it moves today, what
 * is said of it, what comes next and how its market trades, in one market or every one. Only
 * the open tab reads its sources.
 */
export function OverviewPage() {
  const { t } = useTranslation();
  const { tab, market } = route.useSearch();
  const navigate = route.useNavigate();
  const shown = overviewMarket(tab, market);

  const selectTab = (next: OverviewTab) =>
    void navigate({
      search: (search) => ({ ...search, tab: next }),
      replace: true,
    });

  const panels: Record<OverviewTab, ReactNode> = {
    [OverviewTab.Today]: (
      <>
        <InboxSection />
        <Section
          title={t("account.title")}
          action={
            <Link
              to="/account"
              search={{ market: shown ?? undefined }}
              className="flex items-center gap-1 text-[0.8125rem] text-muted hover:text-foreground">
              {t("account.open")}
              <Icon icon={ArrowRight01Icon} className="size-3.5" />
            </Link>
          }>
          <AccountTotals market={shown} />
        </Section>
        <TodaysMoves market={shown} />
      </>
    ),
    [OverviewTab.News]: (
      <>
        <FollowedSection
          market={shown}
          title={t("news.headlines.title")}
          hint={t("news.headlines.description", {
            days: HEADLINE_DAYS,
          })}
          unfollowed={t("news.headlines.unfollowed")}>
          {(symbols) => <HeadlineList symbols={symbols} />}
        </FollowedSection>
        <Section
          title={t("themes.title")}
          description={t("themes.description")}>
          <ThemeList />
        </Section>
      </>
    ),
    [OverviewTab.Calendar]: (
      <FollowedSection
        market={shown}
        title={t("calendar.title")}
        description={t("calendar.description", { days: CALENDAR_DAYS })}
        hint={t("calendar.hint")}
        unfollowed={t("calendar.unfollowed")}>
        {(symbols) => <UpcomingEvents symbols={symbols} />}
      </FollowedSection>
    ),
    [OverviewTab.Market]: <MarketTab market={shown ?? Market.TW} />,
  };

  return (
    <Tabs
      selectedKey={tab}
      onSelectionChange={(key) => {
        if (isEnumValue(OverviewTab, key)) selectTab(key);
      }}
      className="h-full gap-0">
      <Page
        title={t("nav.overview")}
        header={
          <ViewOptions
            tabs
            label={t("nav.overview")}
            options={Object.values(OverviewTab).map((id) => ({
              id,
              label: t(`overview.tabs.${id}`),
            }))}
            value={tab}
            onChange={selectTab}
            className="min-w-0 @max-[36rem]/header:compact-options"
          />
        }
        controls={
          <MarketMenu
            value={shown}
            every={tab !== OverviewTab.Market}
            onChange={(picked) =>
              void navigate({
                search: { tab, market: picked ?? undefined },
                replace: true,
              })
            }
          />
        }>
        {Object.values(OverviewTab).map((each) => (
          <Tabs.Panel
            key={each}
            id={each}
            className="mt-0 flex flex-col gap-0 p-0">
            {panels[each]}
          </Tabs.Panel>
        ))}
      </Page>
    </Tabs>
  );
}
