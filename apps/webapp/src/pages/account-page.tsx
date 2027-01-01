import type { ReactNode } from "react";

import { Tabs } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { AccountTab } from "@solyx/api/account-tab";
import type { Market } from "@solyx/core/market";
import { isEnumValue } from "@solyx/utils/is";

import { orpc } from "../app/rpc.ts";
import { Loaded } from "../components/loaded.tsx";
import { MarketFilter } from "../components/market-filter.tsx";
import { Page } from "../components/page.tsx";
import { Section } from "../components/section.tsx";
import { ViewOptions } from "../components/view-options.tsx";
import { AccountTotals } from "../modules/account/account-totals.tsx";
import { FillsTable } from "../modules/account/fills-table.tsx";
import { PositionsTable } from "../modules/account/positions-table.tsx";
import { TradeReview } from "../modules/account/trade-review.tsx";
import { WorkingOrders } from "../modules/account/working-orders.tsx";

const route = getRouteApi("/account");

function Holdings({ market }: { market: Market | null }) {
  const { t } = useTranslation();
  const query = useQuery(orpc.account.summary.queryOptions());

  return (
    <>
      <Section title={t("account.unrealized-gain")}>
        <AccountTotals market={market} />
      </Section>
      <Section title={t("account.positions")}>
        <Loaded query={query}>
          {({ positions }) => (
            <PositionsTable
              positions={positions.filter(
                ({ instrument }) =>
                  market === null || instrument.market === market
              )}
            />
          )}
        </Loaded>
      </Section>
    </>
  );
}

/** What the account holds, has ordered and has made, in one market or every one; only the open tab reads its sources. */
export function AccountPage() {
  const { t } = useTranslation();
  const { tab, market: picked } = route.useSearch();
  const navigate = route.useNavigate();
  const market = picked ?? null;

  const selectTab = (next: AccountTab) =>
    void navigate({
      search: (search) => ({ ...search, tab: next }),
      replace: true,
    });

  const panels: Record<AccountTab, ReactNode> = {
    [AccountTab.Holdings]: <Holdings market={market} />,
    [AccountTab.Orders]: (
      <>
        <Section title={t("account.working")}>
          <WorkingOrders market={market} showEmpty />
        </Section>
        <Section title={t("account.fills")}>
          <FillsTable market={market} />
        </Section>
      </>
    ),
    [AccountTab.Review]: <TradeReview market={market} />,
  };

  return (
    <Tabs
      selectedKey={tab}
      onSelectionChange={(key) => {
        if (isEnumValue(AccountTab, key)) selectTab(key);
      }}
      className="h-full gap-0">
      <Page
        title={t("nav.account")}
        header={
          <ViewOptions
            tabs
            label={t("nav.account")}
            options={Object.values(AccountTab).map((id) => ({
              id,
              label: t(`account.tabs.${id}`),
            }))}
            value={tab}
            onChange={selectTab}
            className="min-w-0 @max-[36rem]/header:compact-options"
          />
        }
        controls={
          <MarketFilter
            value={market}
            onChange={(next) =>
              void navigate({
                search: { tab, market: next ?? undefined },
                replace: true,
              })
            }
          />
        }>
        {Object.values(AccountTab).map((each) => (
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
