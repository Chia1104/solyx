import { useEffect, useMemo, useState } from "react";

import { LineSeries, LineStyle } from "lightweight-charts";
import type {
  ChartOptions,
  DeepPartial,
  IChartApi,
  LineSeriesPartialOptions,
} from "lightweight-charts";
import { useTranslation } from "react-i18next";

import type { PriceTargets as Targets } from "@solyx/core/estimates";
import { Chart } from "@solyx/trading-chart/chart";
import { Series } from "@solyx/trading-chart/series";

import { usePaletteColors } from "../../app/theme.ts";
import { LINE_COLORS } from "../market/chart-palette.ts";
import { chartTheme } from "../market/chart-series.ts";
import { numberFormats } from "../market/number-formats.ts";

type TargetLine = "price" | "mean" | "high" | "low";

function TargetSeries({
  targets,
  line,
  color,
}: {
  targets: readonly Targets[];
  line: TargetLine;
  color: string;
}) {
  const { i18n } = useTranslation();
  const { price } = numberFormats(i18n.language);
  const bound = line === "high" || line === "low";

  const options = useMemo<LineSeriesPartialOptions>(
    () => ({
      color,
      lineWidth: bound ? 1 : 2,
      lineStyle: bound ? LineStyle.Dashed : LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: {
        type: "custom",
        minMove: 0.01,
        formatter: (value: number) => price.format(value),
      },
    }),
    [color, bound, price]
  );

  const data = useMemo(
    () => targets.map((each) => ({ time: each.date, value: each[line] })),
    [targets, line]
  );

  return <Series definition={LineSeries} data={data} options={options} />;
}

/** Where analysts put a share's price now, over how their targets and the price have moved. */
export function PriceTargets({
  targets,
}: {
  /** Oldest first. */
  targets: readonly Targets[];
}) {
  const { t, i18n } = useTranslation();
  const colors = usePaletteColors();
  const { price, indicator, percentChange } = numberFormats(i18n.language);
  const [chart, setChart] = useState<IChartApi | null>(null);

  const options = useMemo<DeepPartial<ChartOptions>>(
    () => ({
      ...chartTheme(colors),
      timeScale: { borderVisible: false, lockVisibleTimeRangeOnResize: true },
      localization: { locale: i18n.language },
    }),
    [colors, i18n.language]
  );

  // The series set their data first.
  useEffect(() => {
    chart?.timeScale().fitContent();
  }, [chart, targets]);

  const newest = targets.at(-1);

  if (!newest) return null;

  const lines = [
    { line: "price", color: LINE_COLORS.holding },
    { line: "mean", color: colors.accent },
    { line: "high", color: LINE_COLORS.slow },
    { line: "low", color: LINE_COLORS.dealer },
  ] as const satisfies { line: TargetLine; color: string }[];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1 tabular-nums">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-2xl font-semibold">
            {indicator.format(newest.mean)}
          </span>
          <span className="text-sm">
            {t("fundamentals.targets.from-price", {
              change: percentChange.format(newest.mean / newest.price - 1),
              price: price.format(newest.price),
            })}
          </span>
        </p>
        <p className="text-xs text-muted">
          {t("fundamentals.targets.range", {
            date: newest.date,
            low: price.format(newest.low),
            high: price.format(newest.high),
          })}
        </p>
      </div>
      <figure className="flex flex-col gap-2">
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          {lines.map(({ line, color }) => (
            <span key={line} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-0.5 w-4 rounded-full"
                style={{ background: color }}
              />
              {t(`fundamentals.targets.lines.${line}`)}
            </span>
          ))}
        </figcaption>
        <Chart ref={setChart} options={options} className="h-64">
          {lines.map(({ line, color }) => (
            <TargetSeries
              key={line}
              targets={targets}
              line={line}
              color={color}
            />
          ))}
        </Chart>
      </figure>
    </div>
  );
}
