import { Button } from "@heroui/react";
import { useTranslation } from "react-i18next";

import type { RanBacktest } from "@solyx/agent/wire";
import { BacktestMode } from "@solyx/api/backtests";
import { symbolLabel } from "@solyx/core/market";

import { useOpenBacktest } from "./backtest-history.tsx";
import { panelSetup } from "./ran-backtest.ts";

/** The single backtests a script ran, each opened in the backtest panel to work on further. */
export function RanBacktests({ backtests }: { backtests: RanBacktest[] }) {
  const { t } = useTranslation();
  const open = useOpenBacktest();

  return (
    <div className="flex flex-col items-start gap-1">
      <p className="text-xs text-muted">{t("backtests.bridge.ran")}</p>
      <div className="flex flex-wrap gap-1.5">
        {backtests.map((ran, index) => (
          <Button
            // The same run is kept once, so what it asked for names it.
            key={JSON.stringify(ran)}
            size="sm"
            variant="tertiary"
            onPress={() =>
              open({ mode: BacktestMode.Run, setup: panelSetup(ran) })
            }>
            {t("backtests.bridge.open", {
              symbol: symbolLabel(ran.symbol),
              index: index + 1,
            })}
          </Button>
        ))}
      </div>
      <p className="text-xs text-muted">{t("backtests.bridge.nearest")}</p>
    </div>
  );
}
