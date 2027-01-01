import { ChartAverageIcon } from "@hugeicons/core-free-icons";
import { useTranslation } from "react-i18next";

import {
  INDICATOR_GROUPS,
  IndicatorGroup,
  offeredIndicators,
} from "@solyx/api/chart-indicator";
import type { Interval } from "@solyx/core/candles";
import type { Market } from "@solyx/core/market";

import { ToggleMenu } from "../../components/toggle-menu.tsx";

import { useIndicatorStore } from "./indicator-store.ts";

/**
 * The chart's indicators for a listing of `market` on bars of `interval`; one it cannot draw
 * stays as the user left it.
 */
export function IndicatorMenu({
  market,
  interval,
}: {
  market: Market;
  interval: Interval;
}) {
  const { t } = useTranslation();
  const enabled = useIndicatorStore((state) => state.enabled);
  const setEnabled = useIndicatorStore((state) => state.setEnabled);

  const offered = offeredIndicators(market, interval);

  const sections = Object.values(IndicatorGroup).flatMap((group) => {
    const options = INDICATOR_GROUPS[group]
      .filter((indicator) => offered.includes(indicator))
      .map((indicator) => ({
        id: indicator,
        label: t(`chart.indicators.${indicator}`),
      }));

    return options.length === 0
      ? []
      : [{ id: group, label: t(`chart.indicator-groups.${group}`), options }];
  });

  return (
    <ToggleMenu
      label={t("chart.indicators-label")}
      icon={ChartAverageIcon}
      sections={sections}
      selected={enabled.filter((indicator) => offered.includes(indicator))}
      onChange={(next) =>
        setEnabled([
          ...next,
          ...enabled.filter((indicator) => !offered.includes(indicator)),
        ])
      }
    />
  );
}
