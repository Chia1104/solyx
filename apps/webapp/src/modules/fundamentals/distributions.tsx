import { Table } from "@heroui/react";
import { uniq } from "es-toolkit";
import { useTranslation } from "react-i18next";

import type { ListingDistributions } from "@solyx/api/fundamentals";
import type { Dividend, DistributionYear } from "@solyx/core/fundamentals";
import { currencyOf } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";

import { numberFormats } from "../market/number-formats.ts";

import { TILE_GRID, Tile, useTrendText } from "./trend-tile.tsx";

const NUMBER = "text-end tabular-nums";

/** A distribution's cash or stock by the year it went ex; nothing where no year had any. */
function YearsTile({
  label,
  years,
  of,
}: {
  label: string;
  years: readonly DistributionYear[];
  of: (year: DistributionYear) => number;
}) {
  const { t, i18n } = useTranslation();
  const { titled } = useTrendText();
  const { price } = numberFormats(i18n.language);
  const newest = years.at(-1);

  if (!newest || years.every((year) => of(year) === 0)) return null;

  return (
    <Tile
      label={label}
      figure={price.format(of(newest))}
      note={t("fundamentals.distributions.year-so-far", {
        year: String(newest.year),
      })}
      marks={years.map((year) => ({
        key: String(year.year),
        figure: of(year),
        title: titled(String(year.year), price.format(of(year))),
      }))}
    />
  );
}

/** The distributions decided on whose days are still to come. */
function AheadTable({
  market,
  ahead,
}: {
  market: Market;
  ahead: readonly Dividend[];
}) {
  const { t, i18n } = useTranslation();
  const { price } = numberFormats(i18n.language);
  const title = t("fundamentals.distributions.ahead");

  const days = (...dates: (string | null)[]) =>
    uniq(dates.filter((date) => date !== null)).join(" / ") ||
    t("fundamentals.distributions.not-set");

  const amount = (value: number) => (value === 0 ? "–" : price.format(value));

  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content aria-label={title} className="whitespace-nowrap">
            <Table.Header>
              <Table.Column isRowHeader>
                {t("fundamentals.distributions.period")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.distributions.cash", {
                  currency: currencyOf(market),
                })}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.distributions.stock")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.distributions.ex-day")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.distributions.paid-on")}
              </Table.Column>
            </Table.Header>
            <Table.Body>
              {ahead.map((each, index) => (
                <Table.Row key={index} id={index}>
                  <Table.Cell>{each.period}</Table.Cell>
                  <Table.Cell className={NUMBER}>
                    {amount(each.cash)}
                  </Table.Cell>
                  <Table.Cell className={NUMBER}>
                    {amount(each.stock)}
                  </Table.Cell>
                  <Table.Cell className={NUMBER}>
                    {days(each.cashExDate, each.stockExDate)}
                  </Table.Cell>
                  <Table.Cell className={NUMBER}>
                    {days(each.cashPaidOn)}
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
    </div>
  );
}

/** What a listing paid over the last year against its close, what went ex each year, and what is still to come. */
export function Distributions({
  market,
  distributions: { trailingCash, years, ahead, yield: paid },
}: {
  market: Market;
  distributions: ListingDistributions;
}) {
  const { t, i18n } = useTranslation();
  const { price, fineShare } = numberFormats(i18n.language);
  const currency = currencyOf(market);

  if (years.length === 0 && ahead.length === 0) {
    return (
      <p className="text-sm text-muted">
        {t("fundamentals.distributions.empty")}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1 tabular-nums">
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="text-2xl font-semibold">
            {price.format(trailingCash)} {currency}
          </span>
          {paid ? (
            <span className="text-sm">
              {t("fundamentals.distributions.yield", {
                share: fineShare.format(paid.share),
              })}
            </span>
          ) : null}
        </p>
        <p className="text-xs text-muted">
          {t("fundamentals.distributions.trailing")}
          {paid
            ? ` · ${t("fundamentals.distributions.against", { date: paid.asOf, close: price.format(paid.close) })}`
            : null}
        </p>
      </div>
      {years.length > 0 ? (
        <div className={TILE_GRID}>
          <YearsTile
            label={t("fundamentals.distributions.cash-by-year", { currency })}
            years={years}
            of={({ cash }) => cash}
          />
          <YearsTile
            label={t("fundamentals.distributions.stock-by-year", { currency })}
            years={years}
            of={({ stock }) => stock}
          />
        </div>
      ) : null}
      {ahead.length > 0 ? <AheadTable market={market} ahead={ahead} /> : null}
    </div>
  );
}
