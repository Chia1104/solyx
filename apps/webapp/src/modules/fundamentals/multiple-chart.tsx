import { useEffect, useMemo, useState } from "react";

import { LineSeries } from "lightweight-charts";
import type {
  ChartOptions,
  DeepPartial,
  IChartApi,
  LineSeriesPartialOptions,
} from "lightweight-charts";
import { useTranslation } from "react-i18next";

import type { MultipleRange, WeeklyMultiple } from "@solyx/core/fundamentals";
import { Chart } from "@solyx/trading-chart/chart";
import { Series } from "@solyx/trading-chart/series";

import { usePaletteColors } from "../../app/theme.ts";
import { LINE_COLORS, faded } from "../market/chart-palette.ts";
import { chartTheme, level } from "../market/chart-series.ts";
import { numberFormats } from "../market/number-formats.ts";

import { multipleRuns } from "./multiple-runs.ts";

const BAND_OPACITY = 0.14;

/** A multiple week by week, all of it in view, over the band its middle half of weeks fell in and their median. */
export function MultipleChart({
  weeks,
  range,
}: {
  weeks: readonly WeeklyMultiple[];
  range: MultipleRange;
}) {
  const { t, i18n } = useTranslation();
  const colors = usePaletteColors();
  const { indicator } = numberFormats(i18n.language);
  const [chart, setChart] = useState<IChartApi | null>(null);
  const runs = useMemo(() => multipleRuns(weeks), [weeks]);

  const options = useMemo<DeepPartial<ChartOptions>>(
    () => ({
      ...chartTheme(colors),
      timeScale: { borderVisible: false, lockVisibleTimeRangeOnResize: true },
      localization: { locale: i18n.language },
    }),
    [colors, i18n.language]
  );

  const line = useMemo<LineSeriesPartialOptions>(
    () => ({
      color: colors.accent,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: {
        type: "custom",
        minMove: 0.01,
        formatter: (value: number) => indicator.format(value),
      },
    }),
    [colors.accent, indicator]
  );

  const medians = useMemo(() => [level(range.median)], [range.median]);

  const bands = useMemo(
    () => [
      {
        low: range.middle.from,
        high: range.middle.to,
        color: faded(LINE_COLORS.level, BAND_OPACITY),
      },
    ],
    [range.middle.from, range.middle.to]
  );

  // The series set their data first.
  useEffect(() => {
    chart?.timeScale().fitContent();
  }, [chart, runs]);

  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted tabular-nums">
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-0.5 w-4 rounded-full"
            style={{ background: colors.accent }}
          />
          {t("fundamentals.valuation.weekly")}
        </span>
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="w-4 border-t border-dashed"
            style={{ borderColor: LINE_COLORS.level }}
          />
          {t("fundamentals.valuation.median", {
            multiple: indicator.format(range.median),
          })}
        </span>
        <span className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="h-2.5 w-4 rounded-[2px]"
            style={{ background: faded(LINE_COLORS.level, BAND_OPACITY * 2) }}
          />
          {t("fundamentals.valuation.middle", {
            from: indicator.format(range.middle.from),
            to: indicator.format(range.middle.to),
          })}
        </span>
      </figcaption>
      <Chart ref={setChart} options={options} className="h-64">
        {runs.map((points, index) => (
          <Series
            key={index}
            definition={LineSeries}
            data={points}
            options={line}
            // Drawn once, on the scale every run shares.
            priceLines={index === 0 ? medians : undefined}
            bands={index === 0 ? bands : undefined}
          />
        ))}
      </Chart>
    </figure>
  );
}
