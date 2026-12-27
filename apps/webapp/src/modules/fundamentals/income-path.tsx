import { useState } from "react";

import { cn } from "@heroui/react";
import { scaleLinear } from "d3-scale";
import { useTranslation } from "react-i18next";

import { IncomeLine, incomePath, quarterOf } from "@solyx/core/fundamentals";
import type { QuarterStatement } from "@solyx/core/fundamentals";
import { cssPercent } from "@solyx/utils/format";

import { OptionSelect } from "../../components/option-select.tsx";
import { numberFormats } from "../market/number-formats.ts";

/** What lies between two lines of a statement, which it does not split. */
function between(from: IncomeLine, to: IncomeLine) {
  if (to === IncomeLine.GrossProfit) return "cost";

  const afterCost = from !== IncomeLine.Revenue;

  if (to === IncomeLine.OperatingIncome) {
    return afterCost ? "expenses" : "cost-and-expenses";
  }

  if (from === IncomeLine.OperatingIncome) return "rest";

  return afterCost ? "expenses-and-rest" : "everything";
}

interface PathRow {
  key: string;
  label: string;
  amount: number;
  /** Where its bar starts and ends, on the statement's amounts. */
  bar: [number, number];
  /** Whether it is what lies between two lines rather than a line. */
  step: boolean;
}

function PathBar({ row, scale }: { row: PathRow; scale(at: number): number }) {
  const [from, to] = row.bar.map(scale).toSorted((a, b) => a - b);

  return (
    <span aria-hidden className="relative h-4 min-w-0">
      <span
        className="absolute inset-y-0 w-px bg-border"
        style={{ left: cssPercent(scale(0)) }}
      />
      <span
        className={cn(
          "absolute inset-y-0 min-w-px rounded-[2px]",
          row.step ? "bg-muted/50" : "bg-accent"
        )}
        style={{ left: cssPercent(from), width: cssPercent(to - from) }}
      />
    </span>
  );
}

/**
 * How a quarter's revenue becomes its net income, each line's bar from zero and what lies between
 * two lines from the one to the other, so a loss reads left of zero. The newest quarter shows
 * until another is picked.
 */
export function IncomePath({
  statements,
}: {
  /** Oldest first. */
  statements: readonly QuarterStatement[];
}) {
  const { t, i18n } = useTranslation();

  const { compactAmount, signedCompactAmount, percent } = numberFormats(
    i18n.language
  );

  const [picked, setPicked] = useState<string | null>(null);

  const statement =
    statements.find(({ periodEnd }) => periodEnd === picked) ??
    statements.at(-1);

  if (!statement) return null;

  const rows = incomePath(statement).flatMap(
    ({ line, amount, since }): PathRow[] => [
      ...(since
        ? [
            {
              key: `to-${line}`,
              label: t(
                `fundamentals.income.between.${between(since.line, line)}`
              ),
              amount: since.change,
              bar: [amount - since.change, amount] satisfies [number, number],
              step: true,
            },
          ]
        : []),
      {
        key: line,
        label: t(`fundamentals.income.lines.${line}`),
        amount,
        bar: [0, amount],
        step: false,
      },
    ]
  );

  const reached = rows.flatMap(({ bar }) => bar);

  const scale = scaleLinear()
    .domain([Math.min(...reached), Math.max(...reached)])
    .range([0, 1]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-medium text-muted">
          {t("fundamentals.income.path")}
        </h3>
        <OptionSelect
          compact
          aria-label={t("fundamentals.income.quarter")}
          value={statement.periodEnd}
          options={statements
            .map(({ periodEnd }) => ({
              id: periodEnd,
              label: t("fundamentals.trends.quarter", quarterOf(periodEnd)),
            }))
            .toReversed()}
          onChange={setPicked}
        />
      </div>
      <ol className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1.5 text-sm">
        {rows.map((row) => (
          <li
            key={row.key}
            className="col-span-4 grid grid-cols-subgrid items-center">
            <span
              className={cn(
                "max-w-40 text-pretty",
                row.step ? "pl-3 text-xs text-muted" : "font-medium"
              )}>
              {row.label}
            </span>
            <PathBar row={row} scale={scale} />
            <span
              className={cn(
                "text-end tabular-nums",
                row.step && "text-xs text-muted"
              )}>
              {(row.step ? signedCompactAmount : compactAmount).format(
                row.amount
              )}
            </span>
            <span className="text-end text-xs text-muted tabular-nums">
              {statement.revenue === 0
                ? "–"
                : percent.format(row.amount / statement.revenue)}
            </span>
          </li>
        ))}
      </ol>
      {statement.unusualCharges ? (
        <p className="text-xs text-muted tabular-nums">
          {t("fundamentals.trends.unusual-charges", {
            amount: compactAmount.format(statement.unusualCharges),
          })}
        </p>
      ) : null}
    </div>
  );
}
