import type { ReactNode } from "react";

import { useQuery } from "@tanstack/react-query";
import { sortBy } from "es-toolkit";
import { useTranslation } from "react-i18next";

import { EventTiming } from "@solyx/core/calendar";
import type { ListingEvent, ResearchEvent } from "@solyx/core/calendar";
import type { SymbolRef } from "@solyx/core/market";

import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";

import {
  CALENDAR_DAYS,
  listingEventsQuery,
  researchEventsQuery,
} from "./calendar-query.ts";
import { EventDay, EventLabel } from "./upcoming-events.tsx";

function DateRow({
  event: { date, timing },
  hint,
  children,
}: {
  event: Pick<ListingEvent | ResearchEvent, "date" | "timing">;
  /** Explains a day whoever holds the event has not set. */
  hint: string;
  children: ReactNode;
}) {
  return (
    <li className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-baseline gap-x-3 py-2 text-sm">
      <EventDay date={date} timing={timing} hint={hint} />
      <span className={timing === EventTiming.Set ? undefined : "text-muted"}>
        {children}
      </span>
    </li>
  );
}

/**
 * One listing's dates ahead, the ones its exchange and filings give and those its report holds,
 * filling the height it is given. The market's releases and closures stay on the overview's calendar.
 */
export function ListingDatesPanel({
  symbol,
  heading,
}: {
  symbol: SymbolRef;
  /** What leads the header row, such as the switch between this and the news. */
  heading: ReactNode;
}) {
  const { t } = useTranslation();
  const filed = useQuery(listingEventsQuery(symbol));
  const research = useQuery(researchEventsQuery([symbol]));

  const rows = sortBy(
    [
      ...(filed.data?.events ?? []).map((event) => ({
        date: event.date,
        row: (
          <DateRow
            key={`${event.kind}:${event.date}:${event.subject}`}
            event={event}
            hint={t("calendar.deadline-hint")}>
            <EventLabel event={event} />
          </DateRow>
        ),
      })),
      ...(research.data ?? []).map((event) => ({
        date: event.date,
        row: (
          <DateRow
            key={`report:${event.date}:${event.label}`}
            event={event}
            hint={t(`calendar.report-hints.${event.timing}`)}>
            <span title={`${event.source} — “${event.quote}”`}>
              {event.label}
              <span className="ms-1.5 text-xs text-muted">
                {t("calendar.from-report")}
              </span>
            </span>
          </DateRow>
        ),
      })),
    ],
    ["date"]
  );

  const pending = filed.isPending || research.isPending;
  const whole = filed.data?.whole !== false && !research.isError;

  return (
    <section
      aria-label={t("calendar.title")}
      className="flex h-full flex-col overflow-hidden">
      <div className="flex h-10 shrink-0 items-center gap-3 px-4">
        {heading}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-2">
        {filed.error ? (
          <LoadError error={filed.error} onRetry={() => void filed.refetch()} />
        ) : null}
        {rows.length > 0 ? (
          <ul className="flex flex-col">{rows.map(({ row }) => row)}</ul>
        ) : pending ? (
          <LoadingState />
        ) : filed.error ? null : (
          <p className="text-sm text-muted">
            {t("calendar.empty", { days: CALENDAR_DAYS })}
          </p>
        )}
        {whole ? null : (
          <p className="text-xs text-warning">{t("calendar.listing-gaps")}</p>
        )}
      </div>
    </section>
  );
}
