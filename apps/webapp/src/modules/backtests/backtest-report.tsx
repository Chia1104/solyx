import { useTranslation } from "react-i18next";

import type { BacktestSetup, Warned } from "@solyx/api/backtests";
import type { BacktestResult } from "@solyx/core/backtest";

import { numberFormats } from "../market/number-formats.ts";

import { readsAllBars, yearChoices } from "./backtest-years.ts";
import {
  RunWarnings,
  useLookAheadWarning,
  useStretchWarnings,
} from "./run-warnings.tsx";
import { MetricsTable, Stretch, runStretches } from "./stretch-figures.tsx";

/** A run's record, each stretch against holding the listing. */
export function BacktestReport({
  setup,
  result,
  onReadLonger,
}: {
  setup: BacktestSetup;
  result: Warned<BacktestResult>;
  onReadLonger: (years: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const stretchWarnings = useStretchWarnings();
  const lookAheadWarning = useLookAheadWarning();
  const stretches = runStretches(result);
  const { market } = setup.symbol;
  const allRead = readsAllBars(market, setup.years, result.all.from);

  const fine = new Intl.NumberFormat(i18n.language, {
    style: "percent",
    maximumFractionDigits: 4,
  });

  // The whole span adds nothing to how thin its halves are.
  const stretched = stretchWarnings(
    stretches.filter(({ stretch }) => stretch !== Stretch.All),
    result.outOfSample
  ).map((warning) =>
    warning.id === "few-trades" && !allRead
      ? {
          ...warning,
          years: yearChoices(setup.interval).find(
            (years) => years > setup.years
          ),
        }
      : warning
  );

  const warnings = [...lookAheadWarning(result.lookAhead), ...stretched];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-xs text-muted tabular-nums">
        {t("backtests.report.span", {
          from: result.all.from,
          to: result.all.to,
          bars: format.amount.format(result.bars),
          interval: t(`chart.intervals.${result.interval}`),
        })}
        {result.outOfSample
          ? ` · ${t("backtests.report.split", { date: result.outOfSample.from })}`
          : null}
        {allRead ? ` · ${t("backtests.report.no-earlier")}` : null}
      </p>
      <RunWarnings warnings={warnings} onReadLonger={onReadLonger} />
      <MetricsTable stretches={stretches} />
      <p className="text-xs text-muted tabular-nums">
        {t("backtests.report.costs", {
          commission: fine.format(result.costs.commissionRate),
          minimum: format.amount.format(result.costs.minCommission),
          tax: fine.format(result.costs.sellTaxRate),
          count: result.costs.slippageTicks,
        })}
        {result.costs.dividendTaxRate > 0
          ? ` · ${t("backtests.report.withheld", { rate: fine.format(result.costs.dividendTaxRate) })}`
          : null}
      </p>
    </div>
  );
}
