import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { SymbolRef } from "@solyx/core/market";
import { cssPercent } from "@solyx/utils/format";

import { numberFormats } from "../market/number-formats.ts";
import { quoteQuery } from "../market/quote-query.ts";

import { rangePlace } from "./research-figures.ts";

/**
 * A range of prices someone finds fair, as a report or analysts do, and once the listing's quote is
 * read where its last price stands against it. The quote is the one the page already shows, so
 * drawing this asks for nothing more.
 */
export function ValuationRange({
  symbol,
  range: { low, high },
  label,
  note,
}: {
  symbol: SymbolRef;
  range: { low: number; high: number };
  /** Names the range with its ends. */
  label: string;
  /** What the range rests on. */
  note: string;
}) {
  const { t, i18n } = useTranslation();
  const { price, percentChange } = numberFormats(i18n.language);
  const { data: quote } = useQuery(quoteQuery(symbol));

  const place = quote ? rangePlace(low, high, quote.last) : null;

  return (
    <section className="flex flex-col gap-2">
      <p className="text-sm">
        <span className="tabular-nums">{label}</span>
        <span className="text-muted"> · {note}</span>
      </p>
      {place && quote ? (
        <>
          <div
            aria-hidden
            className="relative h-1 max-w-md rounded-full bg-surface-secondary">
            <span
              className="absolute inset-y-0 rounded-full bg-muted"
              style={{
                left: cssPercent(place.from),
                right: cssPercent(1 - place.to),
              }}
            />
            <i
              className="absolute -top-[5px] h-3.5 w-0.5 -translate-x-px bg-foreground ring-2 ring-surface"
              style={{ left: cssPercent(place.at) }}
            />
          </div>
          <p className="text-xs text-muted tabular-nums">
            {t(`research.report.price-${place.side}`, {
              price: price.format(quote.last),
              date: quote.date,
              low: percentChange.format(place.fromLow),
              high: percentChange.format(place.fromHigh),
            })}
          </p>
        </>
      ) : null}
    </section>
  );
}
