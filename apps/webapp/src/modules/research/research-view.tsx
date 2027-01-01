import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { SymbolRef } from "@solyx/core/market";
import type { Coverage } from "@solyx/core/research";

import { EnumToggle } from "../../components/enum-toggle.tsx";
import { Loaded } from "../../components/loaded.tsx";
import { PageColumn } from "../../components/page.tsx";
import { DraftButton } from "../agent/draft-button.tsx";

import { ForecastList } from "./forecast-list.tsx";
import { ReportHistory } from "./report-history.tsx";
import { ReportView } from "./report-view.tsx";
import { ResearchPart } from "./research-part.ts";
import { researchCoverageQuery } from "./research-query.ts";

interface Shown {
  part: ResearchPart;
  /** The report's revision its history has open. */
  revision?: number;
}

function CoveragePart({
  symbol,
  coverage,
  shown: { part, revision },
  onShow,
}: {
  symbol: SymbolRef;
  coverage: Coverage;
  shown: Shown;
  onShow: (shown: Shown) => void;
}) {
  const { t } = useTranslation();
  const { report, forecasts, record, stances } = coverage;

  const showRevision = (next: number | undefined) =>
    onShow({ part: ResearchPart.History, revision: next });

  if (!report && forecasts.length === 0) {
    return <p className="p-5 text-sm text-muted">{t("research.empty")}</p>;
  }

  switch (part) {
    case ResearchPart.View:
      return report ? (
        <ReportView report={report} standing={coverage} />
      ) : (
        <p className="p-5 text-sm text-muted">{t("research.report.none")}</p>
      );
    case ResearchPart.Forecasts:
      return (
        <ForecastList
          forecasts={forecasts}
          record={record}
          onRevision={showRevision}
        />
      );
    case ResearchPart.History:
      return (
        <ReportHistory
          symbol={symbol}
          stances={stances}
          revision={revision}
          onRevision={showRevision}
        />
      );
  }
}

/** What the agent holds of a listing: its report in force, its forecasts and the report's revisions. */
export function ResearchView({
  symbol,
  shown,
  onShow,
}: {
  symbol: SymbolRef;
  shown: Shown;
  onShow: (shown: Shown) => void;
}) {
  const { t } = useTranslation();
  const query = useQuery(researchCoverageQuery(symbol));

  return (
    <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
      <PageColumn>
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 @max-[30rem]/main:px-4">
          <EnumToggle
            aria-label={t("research.parts-label")}
            options={Object.values(ResearchPart)}
            value={shown.part}
            labelOf={(part) => t(`research.parts.${part}`)}
            onChange={(part) => onShow({ part })}
          />
          <DraftButton
            label={t("research.deep-analysis")}
            prompt={t("research.deep-analysis-prompt", {
              symbol: symbol.symbol,
            })}
          />
        </div>
        <Loaded query={query}>
          {(coverage) => (
            <CoveragePart
              symbol={symbol}
              coverage={coverage}
              shown={shown}
              onShow={onShow}
            />
          )}
        </Loaded>
      </PageColumn>
    </div>
  );
}
