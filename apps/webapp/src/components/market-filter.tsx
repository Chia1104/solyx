import { useTranslation } from "react-i18next";

import { Market } from "@solyx/core/market";
import { isEnumValue } from "@solyx/utils/is";

import { ViewOptions } from "./view-options.tsx";

// The choice that leaves every market in.
const EVERY_MARKET = "all";

/**
 * Which market a list keeps to, `null` for every market. Without `every` there is no such
 * choice, so `onChange` is only ever given a market.
 */
export function MarketFilter({
  value,
  onChange,
  every = true,
}: {
  value: Market | null;
  onChange: (market: Market | null) => void;
  /** @default true */
  every?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <ViewOptions
      label={t("market-filter.label")}
      className="@max-[24rem]/header:compact-options"
      options={[
        ...(every
          ? [{ id: EVERY_MARKET, label: t("market-filter.every") }]
          : []),
        ...Object.values(Market).map((id) => ({
          id,
          label: t(`market.${id}`),
        })),
      ]}
      value={value ?? EVERY_MARKET}
      onChange={(id) => onChange(isEnumValue(Market, id) ? id : null)}
    />
  );
}
