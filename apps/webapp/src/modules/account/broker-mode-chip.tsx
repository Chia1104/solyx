import { cn } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { BrokerMode } from "@solyx/core/broker";

import { orpc } from "../../app/rpc.ts";

export function BrokerModeChip() {
  const { t } = useTranslation();
  const { data } = useQuery(orpc.account.summary.queryOptions());

  if (!data) return null;

  const paper = data.brokerMode === BrokerMode.Paper;

  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-sm px-2 text-xs font-medium",
        paper
          ? "border border-border bg-surface text-foreground"
          : "bg-accent text-accent-foreground"
      )}>
      {t(`broker-mode.${data.brokerMode}`)}
    </span>
  );
}
