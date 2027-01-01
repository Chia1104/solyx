import { cn } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ListingTab } from "@solyx/api/listing-tab";
import { exchangeDate, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { ReportStance } from "@solyx/core/report";
import type { ReportEntry } from "@solyx/core/research";

import { Section } from "../../components/section.tsx";
import { ListingName } from "../market/listing-name.tsx";
import { numberFormats } from "../market/number-formats.ts";
import { useDirectionColors } from "../market/price-colors.ts";
import { directionOf } from "../market/quote-figures.tsx";
import { quoteQuery } from "../market/quote-query.ts";

import { rangePlace } from "./research-figures.ts";
import { researchStandingQuery } from "./research-query.ts";

/** What each column of the rows holds; folded, a row says it itself. */
const COLUMNS =
  "@min-[44rem]/main:grid-cols-[10rem_minmax(0,1fr)_5.5rem_9.5rem] @min-[44rem]/main:gap-x-5";

function ColumnNames() {
  const { t } = useTranslation();

  return (
    <div
      aria-hidden
      className={cn(
        "hidden text-xs text-muted @min-[44rem]/main:grid",
        COLUMNS
      )}>
      <span>{t("research.list.columns.listing")}</span>
      <span>{t("research.list.columns.thesis")}</span>
      <span>{t("research.list.columns.since")}</span>
      <span>{t("research.list.columns.standing")}</span>
    </div>
  );
}

/** Where a listing's last price stands against the range its report finds fair, once the price is read. */
function FairRange({
  symbol,
  range: { low, high },
}: {
  symbol: SymbolRef;
  range: { low: number; high: number };
}) {
  const { t } = useTranslation();
  const { data: quote } = useQuery(quoteQuery(symbol));

  if (!quote) return null;

  const { side } = rangePlace(low, high, quote.last);

  return (
    <span className="text-xs text-muted">
      {t(`research.list.price-${side}`)}
    </span>
  );
}

/** What the listing returned since its stance was taken, and its index meanwhile; a dash where that cannot be told yet. */
function Standing({ symbol }: { symbol: SymbolRef }) {
  const { t, i18n } = useTranslation();
  const { percentChange } = numberFormats(i18n.language);
  const direction = useDirectionColors(symbol.market);
  const { data: standing, isPending } = useQuery(researchStandingQuery(symbol));

  if (isPending) return null;

  if (!standing) return <span className="text-sm text-muted">–</span>;

  return (
    <span className="flex flex-col text-xs text-muted tabular-nums">
      <span className="flex items-baseline gap-2">
        <span
          className={cn(
            "text-sm font-medium",
            directionOf(direction, standing.change)?.text ?? "text-foreground"
          )}>
          {percentChange.format(standing.change)}
        </span>
        {t("research.list.index", {
          change: percentChange.format(standing.benchmark),
        })}
      </span>
      <span>{t("research.list.from", { date: standing.from })}</span>
    </span>
  );
}

/** One listing's report: its thesis, since when its view holds, how its stance has done, where the price stands in its fair range, and what its next revision has to take in. */
function EntryRow({
  entry: { report, view, signals, passedEvents, openForecasts },
}: {
  entry: ReportEntry;
}) {
  const { t } = useTranslation();
  const { symbol, valuation } = report;

  return (
    <li>
      <Link
        to="/symbol/$market/$symbol"
        params={symbol}
        search={{ tab: ListingTab.Research }}
        className={cn(
          "-mx-2 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 rounded-sm px-2 py-2.5 outline-none hover:bg-default focus-visible:bg-default",
          COLUMNS
        )}>
        <span className="col-span-2 flex min-w-0 flex-col @max-[44rem]/main:flex-row @max-[44rem]/main:flex-wrap @max-[44rem]/main:items-baseline @max-[44rem]/main:gap-x-3 @min-[44rem]/main:col-span-1">
          <span className="flex min-w-0 items-baseline gap-1.5 text-sm">
            <span className="shrink-0 font-medium">{symbol.symbol}</span>
            <ListingName symbol={symbol} className="text-muted" />
          </span>
          {valuation ? <FairRange symbol={symbol} range={valuation} /> : null}
          {openForecasts > 0 ? (
            <span className="text-xs text-muted tabular-nums">
              {t("research.list.open-forecasts", { count: openForecasts })}
            </span>
          ) : null}
          {signals.length > 0 ? (
            <span className="text-xs text-warning">
              {t("research.list.signals", { count: signals.length })}
            </span>
          ) : null}
          {passedEvents.length > 0 ? (
            <span className="text-xs text-warning">
              {t("research.list.passed-events", {
                count: passedEvents.length,
              })}
            </span>
          ) : null}
        </span>
        <span className="col-span-2 line-clamp-2 text-[0.8125rem] leading-5 @min-[44rem]/main:col-span-1">
          {report.thesis}
        </span>
        <span className="text-xs leading-5 text-muted tabular-nums">
          <span className="@min-[44rem]/main:sr-only">
            {t("research.list.columns.since")}{" "}
          </span>
          {exchangeDate(symbol.market, new Date(view.revisedAt))}
        </span>
        <Standing symbol={symbol} />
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
        title={t(`research.stance.${stance}`)}
        count={taken.length}>
        <ColumnNames />
        <ul className="-my-2.5 flex flex-col">
          {taken.map((entry) => (
            <EntryRow key={symbolKey(entry.report.symbol)} entry={entry} />
          ))}
        </ul>
      </Section>
    );
  });
}
