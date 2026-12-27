import type { ReactNode } from "react";

import { cn } from "@heroui/react";
import { useTranslation } from "react-i18next";

import { cssPercent } from "@solyx/utils/format";

import { ChartMark } from "../../components/chart-mark.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { columnScale } from "./trend-columns.ts";

/** Tiles side by side as they fit. */
export const TILE_GRID =
  "grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6 gap-y-5";

/** One period on a tile: its figure and what hovering it says. */
export interface TrendMark {
  key: string;
  figure: number | null;
  title: string;
}

/**
 * A figure over its periods, oldest first: with the newest highlighted.
 * The plot is only as wide as its columns, so the periods named under it sit at its two ends.
 */
function TrendColumns({ marks }: { marks: readonly TrendMark[] }) {
  const { zero, columns } = columnScale(marks.map(({ figure }) => figure));

  return (
    <div className="flex w-fit max-w-full flex-col gap-1.5">
      <div className="relative h-12">
        <ol className="flex h-full gap-[3px]">
          {marks.map((mark, index) => {
            const place = columns[index];

            return (
              <li key={mark.key} className="relative h-full w-4 min-w-1 shrink">
                <ChartMark label={mark.title}>
                  {place ? (
                    <span
                      className={cn(
                        "absolute inset-x-0 min-h-px",
                        place.falls ? "rounded-b-[2px]" : "rounded-t-[2px]",
                        index === marks.length - 1 ? "bg-accent" : "bg-muted"
                      )}
                      style={{
                        top: cssPercent(place.top),
                        height: cssPercent(place.height),
                      }}
                    />
                  ) : null}
                </ChartMark>
              </li>
            );
          })}
        </ol>
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 h-px bg-border"
          style={{ top: cssPercent(zero) }}
        />
      </div>
      <div
        aria-hidden
        className="flex justify-between gap-3 text-[10px] text-muted tabular-nums">
        <span>{marks.at(0)?.key}</span>
        <span>{marks.at(-1)?.key}</span>
      </div>
    </div>
  );
}

/** A figure's newest period named over its columns. */
export function Tile({
  label,
  figure,
  note,
  marks,
}: {
  label: string;
  /** The newest period's figure. */
  figure: string;
  /** What that figure is of or against. */
  note: ReactNode;
  marks: readonly TrendMark[];
}) {
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <figcaption className="flex flex-col">
        <span className="truncate text-xs text-muted">{label}</span>
        <span className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="font-medium">{figure}</span>
          <span className="text-xs text-muted tabular-nums">{note}</span>
        </span>
      </figcaption>
      <TrendColumns marks={marks} />
    </figure>
  );
}

/** How a period's figure and its change on the year are written. */
export function useTrendText() {
  const { t, i18n } = useTranslation();
  const { percentChange } = numberFormats(i18n.language);

  return {
    titled: (period: string, figure: string) =>
      t("fundamentals.trends.mark", { period, figure }),
    onYear: (change: number | null) =>
      change === null
        ? null
        : ` · ${t("fundamentals.trends.on-year", { change: percentChange.format(change) })}`,
  };
}
