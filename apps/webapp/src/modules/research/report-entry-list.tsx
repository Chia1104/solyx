import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ListingTab } from "@solyx/api/listing-tab";
import { exchangeDate, symbolKey } from "@solyx/core/market";
import { ReportStance } from "@solyx/core/report";
import type { ReportEntry } from "@solyx/core/research";

import { Section } from "../../components/section.tsx";
import { ListingName } from "../market/listing-name.tsx";

/** One listing's report: its thesis, how old it and its view are, and what its next revision has to take in. */
function EntryRow({
  entry: { report, view, signals, passedEvents, openForecasts },
}: {
  entry: ReportEntry;
}) {
  const { t } = useTranslation();
  const { symbol } = report;
  const day = (at: number) => exchangeDate(symbol.market, new Date(at));

  return (
    <li>
      <Link
        to="/symbol/$market/$symbol"
        params={symbol}
        search={{ tab: ListingTab.Research }}
        className="-mx-2 flex flex-col gap-1 rounded-sm px-2 py-2.5 outline-none hover:bg-default focus-visible:bg-default">
        <span className="flex min-w-0 items-baseline gap-1.5 text-sm">
          <span className="shrink-0 font-medium">{symbol.symbol}</span>
          <ListingName symbol={symbol} className="text-muted" />
          <span className="ml-auto shrink-0 text-xs text-muted tabular-nums">
            {t("research.list.revised", { date: day(report.revisedAt) })}
          </span>
        </span>
        <span className="line-clamp-2 text-[0.8125rem] leading-5">
          {report.thesis}
        </span>
        <span className="flex flex-wrap gap-x-3 text-xs text-muted tabular-nums">
          <span>
            {t("research.list.view-since", { date: day(view.revisedAt) })}
          </span>
          {openForecasts > 0 ? (
            <span>
              {t("research.list.open-forecasts", { count: openForecasts })}
            </span>
          ) : null}
          {signals.length > 0 ? (
            <span className="text-warning">
              {t("research.list.signals", { count: signals.length })}
            </span>
          ) : null}
          {passedEvents.length > 0 ? (
            <span className="text-warning">
              {t("research.list.passed-events", {
                count: passedEvents.length,
              })}
            </span>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

/** Reports gathered by the stance they take, in the order given; a stance none takes is left out. */
export function ReportEntryList({
  entries,
}: {
  entries: readonly ReportEntry[];
}) {
  const { t } = useTranslation();

  return Object.values(ReportStance).map((stance) => {
    const taken = entries.filter(({ report }) => report.stance === stance);

    return taken.length === 0 ? null : (
      <Section
        key={stance}
        title={
          <>
            {t(`research.stance.${stance}`)}{" "}
            <span className="font-normal text-muted tabular-nums">
              {taken.length}
            </span>
          </>
        }>
        <ul className="flex flex-col">
          {taken.map((entry) => (
            <EntryRow key={symbolKey(entry.report.symbol)} entry={entry} />
          ))}
        </ul>
      </Section>
    );
  });
}
