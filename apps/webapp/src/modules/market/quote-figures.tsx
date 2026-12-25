import { useEffect, useRef } from "react";

import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { SymbolRef } from "@solyx/core/market";
import { quoteChange } from "@solyx/core/quote";

import { highlight } from "../../components/highlight.ts";
import { Sparkline } from "../../components/sparkline.tsx";

import { numberFormats } from "./number-formats.ts";
import { useDirectionColors } from "./price-colors.ts";
import type { DirectionColors } from "./price-colors.ts";
import { quoteQuery } from "./quote-query.ts";

/** The colours of a move in its direction, or `undefined` for none. */
export function directionOf(direction: DirectionColors, change: number) {
  if (change > 0) return direction.rise;

  return change < 0 ? direction.fall : undefined;
}

/** The newest session's line against the close before, drawn in the direction it moved. */
export function QuoteLine({
  symbol,
  className,
}: {
  symbol: SymbolRef;
  className?: string;
}) {
  const { data } = useQuery(quoteQuery(symbol));
  const direction = useDirectionColors(symbol.market);

  if (!data) return <span aria-hidden className={className} />;

  const moved = quoteChange(data);

  return (
    <Sparkline
      points={data.line.map(({ time, close }) => ({ time, value: close }))}
      from={data.hours.open}
      to={data.hours.close}
      baseline={data.previousClose}
      color={
        (moved && directionOf(direction, moved.change)?.solid) ?? "var(--muted)"
      }
      className={className}
    />
  );
}

/**
 * The element of a price that flashes in its direction's colour when `last` moves; while not
 * `enabled` it only keeps track of the price.
 */
export function usePriceFlash(
  last: number | null,
  direction: DirectionColors,
  enabled = true
) {
  const element = useRef<HTMLElement>(null);
  const seen = useRef<number | null>(null);

  useEffect(() => {
    const before = seen.current;

    seen.current = last;

    if (!enabled || last === null || before === null) return;

    const moved = directionOf(direction, last - before);

    if (moved) highlight(element.current, moved.solid);
  }, [enabled, last, direction]);

  return element;
}

/** The newest session's last price, which flashes in its direction's colour when a refresh moves it. */
export function QuotePrice({ symbol }: { symbol: SymbolRef }) {
  const { i18n } = useTranslation();
  const { data } = useQuery(quoteQuery(symbol));
  const direction = useDirectionColors(symbol.market);
  const last = data?.last ?? null;
  const element = usePriceFlash(last, direction);

  if (last === null) return null;

  return (
    <span ref={element} className="-mx-1 rounded-sm px-1">
      {numberFormats(i18n.language).price.format(last)}
    </span>
  );
}

/** The change since the close before, in percent and in the colour of its direction. */
export function QuoteChange({ symbol }: { symbol: SymbolRef }) {
  const { i18n } = useTranslation();
  const { data } = useQuery(quoteQuery(symbol));
  const direction = useDirectionColors(symbol.market);

  const moved = data ? quoteChange(data) : null;

  if (!moved) return null;

  return (
    <span
      className={directionOf(direction, moved.change)?.text ?? "text-muted"}>
      {numberFormats(i18n.language).quotePercentChange.format(moved.percent)}
    </span>
  );
}
