import { useTranslation } from "react-i18next";

import { analystsIn } from "@solyx/core/estimates";
import type { RatingCounts } from "@solyx/core/estimates";
import { cssPercent } from "@solyx/utils/format";

import { ChartMark } from "../../components/chart-mark.tsx";
import { LINE_COLORS, faded } from "../market/chart-palette.ts";

import { monthEnds } from "./month-ends.ts";

/** From the most hopeful to the least; red and green stay with a price's direction. */
const RATINGS = [
  { key: "strong-buy", of: "strongBuy", color: LINE_COLORS.fast },
  { key: "buy", of: "buy", color: faded(LINE_COLORS.fast, 0.55) },
  { key: "hold", of: "hold", color: faded(LINE_COLORS.level, 0.6) },
  {
    key: "underperform",
    of: "underperform",
    color: faded(LINE_COLORS.slow, 0.55),
  },
  { key: "sell", of: "sell", color: LINE_COLORS.slow },
] as const satisfies {
  key: string;
  of: keyof Omit<RatingCounts, "date">;
  color: string;
}[];

/** Months shown, so the newest stands beside the same one a year before. */
const MONTHS = 13;

/** How many analysts rate a listing each way now, over each month's last count as shares of its analysts. */
export function AnalystRatings({
  ratings,
}: {
  /** Oldest first. */
  ratings: readonly RatingCounts[];
}) {
  const { t } = useTranslation();
  const newest = ratings.at(-1);

  if (!newest) return null;

  const describe = (counts: RatingCounts) =>
    RATINGS.map(
      ({ key, of }) => `${t(`fundamentals.ratings.kinds.${key}`)} ${counts[of]}`
    ).join(" · ");

  const months = monthEnds(ratings, MONTHS);

  return (
    <div className="flex flex-col gap-4">
      <p className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
        <span className="text-2xl font-semibold">
          {t("fundamentals.ratings.analysts", { count: analystsIn(newest) })}
        </span>
        <span className="text-xs text-muted">{newest.date}</span>
      </p>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums">
        {RATINGS.map(({ key, of, color }) => (
          <li key={key} className="flex items-center gap-1.5">
            <i
              aria-hidden
              className="size-2.5 rounded-[2px]"
              style={{ backgroundColor: color }}
            />
            <span className="text-muted">
              {t(`fundamentals.ratings.kinds.${key}`)}
            </span>
            {newest[of]}
          </li>
        ))}
      </ul>
      <figure className="flex w-fit max-w-full flex-col gap-1.5">
        <ol className="flex h-28 gap-1.5">
          {months.map((counts) => {
            const analysts = analystsIn(counts);

            return (
              <li key={counts.date} className="relative w-7 min-w-2 shrink">
                <ChartMark
                  label={`${counts.date} ${describe(counts)}`}
                  tooltip={
                    <>
                      <span className="font-medium">{counts.date}</span>
                      <span className="text-muted">{describe(counts)}</span>
                    </>
                  }>
                  <span className="absolute inset-0 flex flex-col gap-px overflow-hidden rounded-[2px]">
                    {RATINGS.map(({ key, of, color }) =>
                      counts[of] === 0 ? null : (
                        <span
                          key={key}
                          style={{
                            height: cssPercent(counts[of] / analysts),
                            backgroundColor: color,
                          }}
                        />
                      )
                    )}
                  </span>
                </ChartMark>
              </li>
            );
          })}
        </ol>
        <figcaption className="flex justify-between text-[10px] text-muted tabular-nums">
          <span>{months.at(0)?.date}</span>
          <span>{months.at(-1)?.date}</span>
        </figcaption>
      </figure>
    </div>
  );
}
