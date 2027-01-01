import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { SymbolRef } from "@solyx/core/market";
import type { Coverage } from "@solyx/core/research";

import { Loaded } from "../../components/loaded.tsx";
import { PageColumn } from "../../components/page.tsx";
import { ViewOptions } from "../../components/view-options.tsx";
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

  const analyze = (
    <DraftButton
      variant="primary"
      label={t("research.deep-analysis")}
      prompt={t("research.deep-analysis-prompt", { symbol: symbol.symbol })}
    />
  );

  const unreported = (message: string) => (
    <div className="flex flex-wrap items-center justify-between gap-3 p-5 @max-[30rem]/main:p-4">
      <p className="text-sm text-muted">{message}</p>
      {analyze}
    </div>
  );

  if (!report && forecasts.length === 0) {
    return unreported(t("research.empty"));
  }

  switch (part) {
    case ResearchPart.View:
      return report ? (
        <ReportView report={report} standing={coverage} action={analyze} />
      ) : (
        unreported(t("research.report.none"))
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

/** The parts of a listing's research, beside the listing's tabs. */
export function ResearchParts({
  part,
  onShow,
}: {
  part: ResearchPart;
  onShow: (shown: Shown) => void;
}) {
  const { t } = useTranslation();

  return (
    <ViewOptions
      label={t("research.parts-label")}
      options={Object.values(ResearchPart).map((id) => ({
        id,
        label: t(`research.parts.${id}`),
      }))}
      value={part}
      onChange={(next) => onShow({ part: next })}
      className="ml-auto shrink-0 @max-[46rem]/header:compact-options"
    />
  );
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
  const query = useQuery(researchCoverageQuery(symbol));

  return (
    <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
      <PageColumn>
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
