import { useTranslation } from "react-i18next";

import type { ScanSetup } from "@solyx/api/backtests";
import {
  ExitParam,
  STRATEGY_TEMPLATES,
  TemplateParamName,
  axisValues,
  templateParam,
} from "@solyx/core/strategy-templates";
import type {
  GridAxis,
  StrategyTemplate,
  TemplateParam,
} from "@solyx/core/strategy-templates";
import { isEnumValue } from "@solyx/utils/is";

import { numberFormats } from "../market/number-formats.ts";

/** The numbers a grid over `template` may run along: its own, then its exits. */
export const gridParams = (template: StrategyTemplate) => [
  ...Object.keys(STRATEGY_TEMPLATES[template].params),
  ...Object.values(ExitParam),
];

/** Ten steps of `param` from a little below where it starts. */
export function paramAxis(param: string, bounds: TemplateParam): GridAxis {
  const from = Math.max(bounds.min, bounds.initial - 4 * bounds.step);
  const to = Math.min(bounds.max, from + 9 * bounds.step);

  // Rounded so a step such as 0.01 adds up to the value a person would write.
  const round = (value: number) => Number(value.toFixed(6));

  return { param, from: round(from), to: round(to), step: bounds.step };
}

/** The template's own axis for `param`, or ten steps of it from a little below where it starts. */
export function defaultAxis(template: StrategyTemplate, param: string) {
  const { rows, columns } = STRATEGY_TEMPLATES[template].grid;
  const own = [rows, columns].find((axis) => axis.param === param);
  const bounds = templateParam(template, param);

  if (own) return own;

  return bounds ? paramAxis(param, bounds) : { ...rows, param };
}

/**
 * A template's numbers and exits by their names in the window's language, and their values as those
 * numbers read; a strategy the user wrote (`own`) names its numbers itself.
 */
export function useParamWords() {
  const { t, i18n } = useTranslation();

  const percent = new Intl.NumberFormat(i18n.language, {
    style: "percent",
    maximumFractionDigits: 1,
  });

  const { indicator: plain } = numberFormats(i18n.language);

  return {
    label(name: string, own = false) {
      if (own) return name;

      if (isEnumValue(TemplateParamName, name)) {
        return t(`backtests.params.${name}`);
      }

      return isEnumValue(ExitParam, name) ? t(`backtests.form.${name}`) : name;
    },
    value: (name: string, value: number, own = false) =>
      !own && isEnumValue(ExitParam, name)
        ? percent.format(value)
        : plain.format(value),
  };
}

/** A grid cell's name in the window's language: the value of each number it sets. */
export function useCellName({
  rows,
  columns,
  strategy,
}: Pick<ScanSetup, "rows" | "columns" | "strategy">) {
  const { t } = useTranslation();
  const words = useParamWords();
  const own = "name" in strategy;
  const down = axisValues(rows);
  const across = axisValues(columns);

  return (cell: number) =>
    t("backtests.scan.cell", {
      row: words.label(rows.param, own),
      rowValue: words.value(
        rows.param,
        down[Math.floor(cell / across.length)],
        own
      ),
      column: words.label(columns.param, own),
      columnValue: words.value(
        columns.param,
        across[cell % across.length],
        own
      ),
    });
}
