import { cn } from "@heroui/react";
import { useTranslation } from "react-i18next";

import type { IndustrySession as Session } from "@solyx/core/company";
import type { Market } from "@solyx/core/market";

import { ChartMark } from "../../components/chart-mark.tsx";
import { LINE_COLORS } from "../market/chart-palette.ts";
import { numberFormats } from "../market/number-formats.ts";
import { useDirectionColors } from "../market/price-colors.ts";
import { directionOf } from "../market/quote-figures.tsx";

/** How strongly a band is filled, the widest moves first. */
const STRENGTH = [1, 0.75, 0.5, 0.3];

/** How an industry moved over its newest session: by its market value, and how many companies moved how far, from the widest falls to the widest rises. */
export function IndustrySession({
  market,
  session: { date, percent, up, down, flat, bands },
}: {
  market: Market;
  session: Session;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const direction = useDirectionColors(market);

  const bandText = (from: number, index: number) => {
    const least = format.percent.format(from);
    const most = bands[index - 1];

    return most === undefined
      ? t("fundamentals.industry.band-over", { from: least })
      : t("fundamentals.industry.band", {
          from: least,
          to: format.percent.format(most.from),
        });
  };

  const falls = bands.map(({ from, down: companies }, index) => ({
    key: `down-${from}`,
    label: `${t("fundamentals.industry.down")} ${bandText(from, index)}`,
    companies,
    color: direction.fall.solid,
    opacity: STRENGTH[index],
  }));

  const rises = bands.map(({ from, up: companies }, index) => ({
    key: `up-${from}`,
    label: `${t("fundamentals.industry.up")} ${bandText(from, index)}`,
    companies,
    color: direction.rise.solid,
    opacity: STRENGTH[index],
  }));

  const strip = [
    ...falls,
    {
      key: "flat",
      label: t("fundamentals.industry.flat"),
      companies: flat,
      color: LINE_COLORS.level,
      opacity: 0.4,
    },
    ...rises.toReversed(),
  ].filter(({ companies }) => companies > 0);

  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
        {percent === null ? null : (
          <span
            className={cn(
              "text-2xl font-semibold",
              directionOf(direction, percent)?.text
            )}>
            {format.quotePercentChange.format(percent)}
          </span>
        )}
        <span className="text-sm">
          {t("fundamentals.industry.breadth", { up, down, flat })}
        </span>
        <span className="text-xs text-muted">{date}</span>
      </p>
      <ol className="flex h-7 max-w-prose gap-px">
        {strip.map(({ key, label, companies, color, opacity }) => {
          const said = t("fundamentals.industry.companies", {
            label,
            count: companies,
          });

          return (
            <li
              key={key}
              className="relative min-w-1"
              style={{ flexGrow: companies, flexBasis: 0 }}>
              <ChartMark label={said}>
                <span
                  className="absolute inset-0 rounded-[2px]"
                  style={{ backgroundColor: color, opacity }}
                />
              </ChartMark>
            </li>
          );
        })}
      </ol>
      {percent === null ? null : (
        <p className="text-xs text-muted">
          {t("fundamentals.industry.session-note")}
        </p>
      )}
    </div>
  );
}
