import { useState } from "react";

import { Table } from "@heroui/react";
import { useTranslation } from "react-i18next";

import type { ListingEstimates } from "@solyx/api/fundamentals";
import { EstimatedLine, quartersAhead, surprise } from "@solyx/core/estimates";
import type { FiscalQuarter, NextEstimates } from "@solyx/core/estimates";

import { OptionSelect } from "../../components/option-select.tsx";
import { numberFormats } from "../market/number-formats.ts";

const NUMBER = "text-end tabular-nums";

/** How a line's figures are written, an EPS as an amount a share. */
function useLineFormat() {
  const { i18n } = useTranslation();
  const { compactAmount, price } = numberFormats(i18n.language);

  return (line: EstimatedLine, value: number | null) => {
    if (value === null) return "–";

    return line === EstimatedLine.Eps || line === EstimatedLine.AdjustedEps
      ? price.format(value)
      : compactAmount.format(value);
  };
}

/** A company's own fiscal quarter, which a calendar quarter's label would misname. */
function useFiscalQuarter() {
  const { t } = useTranslation();

  return ({ fiscalYear, fiscalQuarter }: FiscalQuarter) =>
    t("fundamentals.estimates.quarter", {
      year: String(fiscalYear),
      quarter: fiscalQuarter,
    });
}

/** What is expected of the next results and when, each line against the same quarter a year before. */
export function NextResults({
  next: { quarter, onYear },
  expectedOn,
  currency,
}: {
  next: NextEstimates;
  expectedOn: string | null;
  currency: string;
}) {
  const { t, i18n } = useTranslation();
  const { percentChange } = numberFormats(i18n.language);
  const format = useLineFormat();
  const named = useFiscalQuarter();

  return (
    <div className="flex flex-col gap-3">
      <p className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
        <span className="text-2xl font-semibold">{named(quarter)}</span>
        <span className="text-sm">
          {expectedOn === null
            ? t("fundamentals.estimates.day-unknown")
            : t("fundamentals.estimates.expected-on", { date: expectedOn })}
        </span>
      </p>
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content
            aria-label={t("fundamentals.estimates.next")}
            className="whitespace-nowrap">
            <Table.Header>
              <Table.Column isRowHeader>
                {t("fundamentals.estimates.line")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.estimates.estimate-in", { currency })}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.estimates.on-year")}
              </Table.Column>
            </Table.Header>
            <Table.Body>
              {Object.values(EstimatedLine).map((line) => (
                <Table.Row key={line} id={line}>
                  <Table.Cell>
                    {t(`fundamentals.estimates.lines.${line}`)}
                  </Table.Cell>
                  <Table.Cell className={NUMBER}>
                    {format(line, quarter.lines[line].estimate)}
                  </Table.Cell>
                  <Table.Cell className={NUMBER}>
                    {onYear[line] === null
                      ? "–"
                      : percentChange.format(onYear[line])}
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

/** One line's estimate in every quarter, newest first, beside what came out once it had. */
export function EstimateHistory({
  quarters,
}: Pick<ListingEstimates, "quarters">) {
  const { t, i18n } = useTranslation();
  const { percentChange } = numberFormats(i18n.language);
  const format = useLineFormat();
  const named = useFiscalQuarter();

  const [line, setLine] = useState<EstimatedLine>(EstimatedLine.AdjustedEps);
  const ahead = new Set(quartersAhead(quarters));

  return (
    <div className="flex flex-col gap-3">
      <OptionSelect
        compact
        aria-label={t("fundamentals.estimates.line")}
        className="self-start"
        value={line}
        options={Object.values(EstimatedLine).map((id) => ({
          id,
          label: t(`fundamentals.estimates.lines.${id}`),
        }))}
        onChange={setLine}
      />
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content
            aria-label={t("fundamentals.estimates.history")}
            className="whitespace-nowrap">
            <Table.Header>
              <Table.Column isRowHeader>
                {t("fundamentals.estimates.fiscal-quarter")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.estimates.estimate")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.estimates.actual")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.estimates.surprise")}
              </Table.Column>
            </Table.Header>
            <Table.Body>
              {quarters.toReversed().map((quarter) => {
                const figures = quarter.lines[line];
                const apart = surprise(figures);

                return (
                  <Table.Row key={named(quarter)} id={named(quarter)}>
                    <Table.Cell className="tabular-nums">
                      {named(quarter)}
                    </Table.Cell>
                    <Table.Cell className={NUMBER}>
                      {format(line, figures.estimate)}
                    </Table.Cell>
                    <Table.Cell className={NUMBER}>
                      {ahead.has(quarter)
                        ? t("fundamentals.estimates.not-out")
                        : format(line, figures.actual)}
                    </Table.Cell>
                    <Table.Cell className={NUMBER}>
                      {apart === null ? "–" : percentChange.format(apart)}
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
    </div>
  );
}
