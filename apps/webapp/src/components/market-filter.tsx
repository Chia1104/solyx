import { useTranslation } from "react-i18next";

import { Market } from "@solyx/core/market";
import { isEnumValue } from "@solyx/utils/is";

import { EnumToggle } from "./enum-toggle.tsx";
import { OptionSelect } from "./option-select.tsx";

// The choice that leaves every market in.
const EVERY_MARKET = "all";

const marketOf = (id: string) => (isEnumValue(Market, id) ? id : null);

/**
 * Which market a page keeps to, `null` for every market. Without `every` there is no such
 * choice, so `onChange` is only ever given a market.
 */
export function MarketMenu({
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
    <OptionSelect
      compact
      quiet
      aria-label={t("market-filter.label")}
      className="-mr-2"
      options={[
        ...(every
          ? [{ id: EVERY_MARKET, label: t("market-filter.every-market") }]
          : []),
        ...Object.values(Market).map((id) => ({
          id,
          label: t(`market.${id}`),
        })),
      ]}
      value={value ?? EVERY_MARKET}
      onChange={(id) => onChange(marketOf(id))}
    />
  );
}

/** The same choice in a row, where it is changed as often as what it narrows is typed. */
export function MarketFilter({
  value,
  onChange,
}: {
  value: Market | null;
  onChange: (market: Market | null) => void;
}) {
  const { t } = useTranslation();

  return (
    <EnumToggle
      words
      aria-label={t("market-filter.label")}
      options={[EVERY_MARKET, ...Object.values(Market)]}
      labelOf={(id) =>
        id === EVERY_MARKET ? t("market-filter.every") : t(`market.${id}`)
      }
      value={value ?? EVERY_MARKET}
      onChange={(id) => onChange(marketOf(id))}
    />
  );
}
