import { useTranslation } from "react-i18next";

import { Interval } from "@solyx/core/candles";

import { OptionSelect } from "../../components/option-select.tsx";

import { ChartKind } from "./chart-kind.ts";

/** Picks a candle interval or switches to the latest session. */
export function IntervalSelect({
  value,
  kind,
  onChange,
}: {
  value: Interval;
  kind: ChartKind;
  /** An interval picked shows bars of it; the session option shows the newest session. */
  onChange: (next: { interval: Interval; kind: ChartKind }) => void;
}) {
  const { t } = useTranslation();

  return (
    <OptionSelect
      compact
      aria-label={t("chart.intervals-label")}
      value={kind === ChartKind.Session ? ChartKind.Session : value}
      options={[
        ...Object.values(Interval).map((id) => ({
          id,
          label: t(`chart.intervals.${id}`),
        })),
        { id: ChartKind.Session, label: t("chart.session") },
      ]}
      onChange={(next) =>
        onChange(
          next === ChartKind.Session
            ? { interval: value, kind: ChartKind.Session }
            : { interval: next, kind: ChartKind.Candles }
        )
      }
    />
  );
}
