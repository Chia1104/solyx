import type { ReactNode } from "react";

import { Tabs } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ResearchScope, ResearchTab } from "@solyx/api/research-scope";
import type { Market } from "@solyx/core/market";
import { isEnumValue } from "@solyx/utils/is";

import { inWindow } from "../app/device.ts";
import { EnumToggle } from "../components/enum-toggle.tsx";
import { Loaded } from "../components/loaded.tsx";
import { MarketMenu } from "../components/market-filter.tsx";
import { Page } from "../components/page.tsx";
import { Section } from "../components/section.tsx";
import { ViewOptions } from "../components/view-options.tsx";
import {
  CHANGED_DAYS,
  scopedEntries,
} from "../modules/research/report-entries.ts";
import { ReportEntryList } from "../modules/research/report-entry-list.tsx";
import { researchEntriesQuery } from "../modules/research/research-query.ts";
import { ThemeList } from "../modules/themes/theme-list.tsx";
import { ThemeSettings } from "../modules/themes/theme-settings.tsx";

const route = getRouteApi("/research");

/** Every listing's report the agent keeps, by stance: all of them, those that wait for a revision, or those whose view changed lately. */
function Reports({
  scope,
  market,
  onScope,
}: {
  scope: ResearchScope;
  market: Market | null;
  onScope: (scope: ResearchScope) => void;
}) {
  const { t } = useTranslation();
  const query = useQuery(researchEntriesQuery());

  return (
    <>
      <div className="flex px-5 pt-4 @max-[30rem]/main:px-4">
        <EnumToggle
          words
          aria-label={t("research.list.scope-label")}
          options={Object.values(ResearchScope)}
          value={scope}
          labelOf={(each) => t(`research.list.scopes.${each}`)}
          onChange={onScope}
        />
      </div>
      <Loaded query={query}>
        {(entries) => {
          const shown = scopedEntries(entries, scope, market, Date.now());

          return shown.length > 0 ? (
            <ReportEntryList entries={shown} />
          ) : (
            <p className="p-5 text-sm text-muted">
              {t(
                entries.length === 0
                  ? "research.list.none"
                  : `research.list.empty.${scope}`,
                { count: CHANGED_DAYS }
              )}
            </p>
          );
        }}
      </Loaded>
    </>
  );
}

/** The themes the app watches; writing and removing one stays with this computer's windows. */
function Themes() {
  const { t } = useTranslation();

  return inWindow ? (
    <ThemeSettings />
  ) : (
    <Section title={t("themes.title")} description={t("themes.description")}>
      <ThemeList />
    </Section>
  );
}

/** What is followed over quarters: the agent's report on each listing, and the themes the app watches in the world. */
export function ResearchPage() {
  const { t } = useTranslation();
  const { tab, scope, market } = route.useSearch();
  const navigate = route.useNavigate();

  const show = (change: {
    tab?: ResearchTab;
    scope?: ResearchScope;
    market?: Market;
  }) =>
    void navigate({
      search: (search) => ({ ...search, ...change }),
      replace: true,
    });

  const panels: Record<ResearchTab, ReactNode> = {
    [ResearchTab.Reports]: (
      <Reports
        scope={scope}
        market={market ?? null}
        onScope={(next) => show({ scope: next })}
      />
    ),
    [ResearchTab.Themes]: <Themes />,
  };

  return (
    <Tabs
      selectedKey={tab}
      onSelectionChange={(key) => {
        if (isEnumValue(ResearchTab, key)) show({ tab: key });
      }}
      className="h-full gap-0">
      <Page
        title={t("nav.research")}
        header={
          <ViewOptions
            tabs
            label={t("nav.research")}
            options={Object.values(ResearchTab).map((id) => ({
              id,
              label: t(`research.tabs.${id}`),
            }))}
            value={tab}
            onChange={(next) => show({ tab: next })}
            className="min-w-0"
          />
        }
        controls={
          tab === ResearchTab.Reports ? (
            <MarketMenu
              value={market ?? null}
              onChange={(picked) => show({ market: picked ?? undefined })}
            />
          ) : null
        }>
        {Object.values(ResearchTab).map((each) => (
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
