import { useQuery } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ResearchScope } from "@solyx/api/research-scope";

import { Loaded } from "../components/loaded.tsx";
import { MarketFilter } from "../components/market-filter.tsx";
import { Page } from "../components/page.tsx";
import { ViewOptions } from "../components/view-options.tsx";
import {
  CHANGED_DAYS,
  scopedEntries,
} from "../modules/research/report-entries.ts";
import { ReportEntryList } from "../modules/research/report-entry-list.tsx";
import { researchEntriesQuery } from "../modules/research/research-query.ts";

const route = getRouteApi("/research");

/** Every listing's report the agent keeps, by stance: all of them, those that wait for a revision, or those whose view changed lately. */
export function ResearchPage() {
  const { t } = useTranslation();
  const { scope, market } = route.useSearch();
  const navigate = route.useNavigate();
  const query = useQuery(researchEntriesQuery());

  return (
    <Page
      title={t("nav.research")}
      header={
        <ViewOptions
          label={t("research.list.scope-label")}
          options={Object.values(ResearchScope).map((id) => ({
            id,
            label: t(`research.list.scopes.${id}`),
          }))}
          value={scope}
          onChange={(next) =>
            void navigate({
              search: (search) => ({ ...search, scope: next }),
              replace: true,
            })
          }
          className="min-w-0 @max-[36rem]/header:compact-options"
        />
      }
      controls={
        <MarketFilter
          value={market ?? null}
          onChange={(picked) =>
            void navigate({
              search: { scope, market: picked ?? undefined },
              replace: true,
            })
          }
        />
      }>
      <Loaded query={query}>
        {(entries) => {
          const shown = scopedEntries(
            entries,
            scope,
            market ?? null,
            Date.now()
          );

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
    </Page>
  );
}
