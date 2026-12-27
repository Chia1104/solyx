import type { ReactNode } from "react";

import { useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { currencyOf, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { PageColumn } from "../../components/page.tsx";
import { Section } from "../../components/section.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { Distributions } from "./distributions.tsx";
import { FiledTiles } from "./filed-tiles.tsx";
import { FinancialTrends } from "./financial-trends.tsx";
import {
  balanceSheetsQuery,
  cashFlowsQuery,
  distributionsQuery,
  financialTrendsQuery,
} from "./fundamentals-query.ts";
import { IncomePath } from "./income-path.tsx";

/** What a query answered as `children` draw it, or that it loads or failed, so each part of the page stands on its own. */
function Loaded<Data>({
  query: { data, error, refetch },
  children,
}: {
  query: Pick<UseQueryResult<Data>, "data" | "error" | "refetch">;
  children: (data: Data) => ReactNode;
}) {
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />;

  return data === undefined ? <LoadingState /> : children(data);
}

function IncomeSection({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const query = useQuery(financialTrendsQuery(symbol));

  return (
    <Section
      title={t("fundamentals.income.title")}
      description={t("fundamentals.financials.unit", {
        currency: currencyOf(symbol.market),
      })}>
      <Loaded query={query}>
        {(trends) =>
          !trends || (!trends.quarters.length && !trends.months.length) ? (
            <p className="text-sm text-muted">
              {t("fundamentals.financials.empty")}
            </p>
          ) : (
            <div className="flex flex-col gap-6">
              <IncomePath
                // A quarter picked on one listing is not the next one's.
                key={symbolKey(symbol)}
                statements={trends.quarters.map(({ statement }) => statement)}
              />
              <FinancialTrends market={symbol.market} trends={trends} />
            </div>
          )
        }
      </Loaded>
    </Section>
  );
}

/** Nothing shows for a listing that files none, which the income section says. */
function BalanceSheetSection({ symbol }: { symbol: SymbolRef }) {
  const { t, i18n } = useTranslation();
  const { compactAmount, percent, indicator } = numberFormats(i18n.language);
  const query = useQuery(balanceSheetsQuery(symbol));

  if (query.data?.length === 0) return null;

  return (
    <Section
      title={t("fundamentals.balance.title")}
      description={t("fundamentals.balance.unit", {
        currency: currencyOf(symbol.market),
      })}>
      <Loaded query={query}>
        {(quarters) => (
          <FiledTiles
            quarters={quarters}
            endOf={({ sheet }) => sheet.periodEnd}
            lines={[
              {
                label: t("fundamentals.balance.assets"),
                of: ({ sheet }) => sheet.totalAssets,
                format: compactAmount,
              },
              {
                label: t("fundamentals.balance.liabilities"),
                of: ({ liabilitiesToAssets }) => liabilitiesToAssets,
                format: percent,
              },
              {
                label: t("fundamentals.balance.cash"),
                of: ({ sheet }) => sheet.cash,
                format: compactAmount,
              },
              {
                label: t("fundamentals.balance.current-ratio"),
                of: ({ currentRatio }) => currentRatio,
                format: indicator,
              },
            ]}
          />
        )}
      </Loaded>
    </Section>
  );
}

/** Nothing shows for a listing that files none, which the income section says. */
function CashFlowSection({ symbol }: { symbol: SymbolRef }) {
  const { t, i18n } = useTranslation();
  const { compactAmount } = numberFormats(i18n.language);
  const query = useQuery(cashFlowsQuery(symbol));

  if (query.data?.length === 0) return null;

  const overYear = (amount: number | null) =>
    amount === null
      ? null
      : t("fundamentals.cash-flow.over-year", {
          amount: compactAmount.format(amount),
        });

  return (
    <Section
      title={t("fundamentals.cash-flow.title")}
      description={t("fundamentals.financials.unit", {
        currency: currencyOf(symbol.market),
      })}>
      <Loaded query={query}>
        {(quarters) => (
          <FiledTiles
            quarters={quarters}
            endOf={({ flow }) => flow.periodEnd}
            lines={[
              {
                label: t("fundamentals.cash-flow.operating"),
                of: ({ flow }) => flow.operating,
                format: compactAmount,
                note: ({ trailingOperating }) => overYear(trailingOperating),
              },
              {
                label: t("fundamentals.cash-flow.capital-expenditure"),
                of: ({ flow }) => flow.capitalExpenditure,
                format: compactAmount,
              },
              {
                label: t("fundamentals.cash-flow.free"),
                of: ({ freeCashFlow }) => freeCashFlow,
                format: compactAmount,
                note: ({ trailingFreeCashFlow }) =>
                  overYear(trailingFreeCashFlow),
              },
            ]}
          />
        )}
      </Loaded>
    </Section>
  );
}

/** A listing's filed statements and what it distributes, each read and shown on its own. */
export function FinancialsView({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const distributions = useQuery(distributionsQuery(symbol));

  return (
    <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
      <PageColumn>
        <IncomeSection symbol={symbol} />
        <BalanceSheetSection symbol={symbol} />
        <CashFlowSection symbol={symbol} />
        <Section
          title={t("fundamentals.distributions.title")}
          description={t("fundamentals.distributions.description")}>
          <Loaded query={distributions}>
            {(data) => (
              <Distributions market={symbol.market} distributions={data} />
            )}
          </Loaded>
        </Section>
      </PageColumn>
    </div>
  );
}
