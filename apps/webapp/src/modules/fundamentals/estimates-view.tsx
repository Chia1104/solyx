import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { SymbolRef } from "@solyx/core/market";

import { Loaded } from "../../components/loaded.tsx";
import { PageColumn } from "../../components/page.tsx";
import { Section } from "../../components/section.tsx";

import { AnalystRatings } from "./analyst-ratings.tsx";
import { EstimateHistory, NextResults } from "./estimate-tables.tsx";
import { analystOpinionQuery, estimatesQuery } from "./fundamentals-query.ts";
import { PriceTargets } from "./price-targets.tsx";

function EstimatesSections({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const query = useQuery(estimatesQuery(symbol));
  const estimates = query.data;

  return (
    <>
      <Section
        title={t("fundamentals.estimates.next")}
        description={t("fundamentals.estimates.source")}>
        <Loaded query={query}>
          {(data) =>
            data?.next ? (
              <NextResults
                next={data.next}
                expectedOn={data.expectedOn}
                currency={data.currency}
              />
            ) : (
              <p className="text-sm text-muted">
                {t(
                  data
                    ? "fundamentals.estimates.none-ahead"
                    : "fundamentals.estimates.empty"
                )}
              </p>
            )
          }
        </Loaded>
      </Section>
      {estimates ? (
        <Section
          title={t("fundamentals.estimates.history")}
          description={t("fundamentals.estimates.history-description", {
            currency: estimates.currency,
          })}>
          <EstimateHistory quarters={estimates.quarters} />
        </Section>
      ) : null}
    </>
  );
}

/** Nothing shows for a listing nobody rates, which the estimates say. */
function OpinionSections({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const query = useQuery(analystOpinionQuery(symbol));

  if (query.data === null) return null;

  return (
    <>
      {query.data?.ratings.length === 0 ? null : (
        <Section
          title={t("fundamentals.ratings.title")}
          description={t("fundamentals.ratings.source")}>
          <Loaded query={query}>
            {(opinion) =>
              opinion && <AnalystRatings ratings={opinion.ratings} />
            }
          </Loaded>
        </Section>
      )}
      {query.data && query.data.targets.length > 0 ? (
        <Section
          title={t("fundamentals.targets.title")}
          description={t("fundamentals.targets.source")}>
          <PriceTargets targets={query.data.targets} />
        </Section>
      ) : null}
    </>
  );
}

/** What analysts expect of a listing: its next results, how past ones came out against that, their ratings and their price targets. */
export function EstimatesView({ symbol }: { symbol: SymbolRef }) {
  return (
    <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
      <PageColumn>
        <EstimatesSections symbol={symbol} />
        <OpinionSections symbol={symbol} />
      </PageColumn>
    </div>
  );
}
