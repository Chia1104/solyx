import { ToggleButton, ToggleButtonGroup, Tooltip } from "@heroui/react";
import {
  BarChartHorizontalIcon,
  CrosshairIcon,
} from "@hugeicons/core-free-icons";
import { useTranslation } from "react-i18next";

import type { Market } from "@solyx/core/market";

import { useLayoutStore } from "../../app/layout-store.ts";
import { Icon } from "../../components/icon.tsx";
import { useTicketStore } from "../proposals/ticket-store.ts";

import { useIndicatorStore } from "./indicator-store.ts";

const ChartTool = {
  Adjusted: "adjusted",
  PickPrice: "pick-price",
  Book: "book",
} as const;

type ChartTool = (typeof ChartTool)[keyof typeof ChartTool];

/**
 * The switches beside a listing's chart: its prices adjusted or as traded, which the session chart
 * has no use for, picking a price on it, and the book, whose element is `bookId`.
 */
export function ChartTools({
  market,
  session,
  bookId,
}: {
  market: Market;
  session: boolean;
  bookId: string;
}) {
  const { t } = useTranslation();
  const tradeRail = useLayoutStore((state) => state.tradeRail);
  const setTradeRail = useLayoutStore((state) => state.setTradeRail);
  const pickingOnChart = useTicketStore((state) => state.pickingOnChart);
  const setPickingOnChart = useTicketStore((state) => state.setPickingOnChart);
  const adjusted = useIndicatorStore((state) => state.adjusted);
  const setAdjusted = useIndicatorStore((state) => state.setAdjusted);

  const tools: ChartTool[] = [
    ...(adjusted ? [ChartTool.Adjusted] : []),
    ...(pickingOnChart ? [ChartTool.PickPrice] : []),
    ...(tradeRail ? [ChartTool.Book] : []),
  ];

  return (
    <ToggleButtonGroup
      aria-label={t("chart.tools")}
      selectionMode="multiple"
      size="sm"
      className="shrink-0"
      selectedKeys={tools}
      onSelectionChange={(keys) => {
        // The session chart leaves the switch out, so its keys say nothing of it.
        if (!session) setAdjusted(keys.has(ChartTool.Adjusted));

        setPickingOnChart(keys.has(ChartTool.PickPrice));
        setTradeRail(keys.has(ChartTool.Book));
      }}>
      {session ? null : (
        <Tooltip>
          <ToggleButton id={ChartTool.Adjusted}>
            {t("chart.adjusted")}
          </ToggleButton>
          <Tooltip.Content>{t("chart.adjusted-hint")}</Tooltip.Content>
        </Tooltip>
      )}
      <Tooltip>
        <ToggleButton
          isIconOnly
          id={ChartTool.PickPrice}
          aria-label={t("order-form.pick-on-chart")}>
          {session ? null : <ToggleButtonGroup.Separator />}
          <Icon icon={CrosshairIcon} />
        </ToggleButton>
        <Tooltip.Content>
          <p className="font-medium">{t("order-form.pick-on-chart")}</p>
          <p className="text-xs">{t("order-form.pick-on-chart-hint")}</p>
        </Tooltip.Content>
      </Tooltip>
      <Tooltip>
        <ToggleButton
          isIconOnly
          id={ChartTool.Book}
          aria-label={t(`depth.book.${market}`)}
          aria-controls={bookId}>
          <ToggleButtonGroup.Separator />
          <Icon icon={BarChartHorizontalIcon} />
        </ToggleButton>
        <Tooltip.Content>{t(`depth.book.${market}`)}</Tooltip.Content>
      </Tooltip>
    </ToggleButtonGroup>
  );
}
