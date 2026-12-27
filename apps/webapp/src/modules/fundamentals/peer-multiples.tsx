import { Table } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { MultipleStanding, PeerStanding } from "@solyx/core/fundamentals";
import type { SymbolRef } from "@solyx/core/market";

import { SectionLoadError } from "../../components/load-error.tsx";
import { Section } from "../../components/section.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { peersQuery } from "./fundamentals-query.ts";

const NUMBER = "text-end tabular-nums";

const MULTIPLES = [
  { key: "price-to-earnings", of: (peers) => peers.priceToEarnings },
  { key: "price-to-book", of: (peers) => peers.priceToBook },
  { key: "dividend-yield", of: (peers) => peers.dividendYield, unit: "%" },
] as const satisfies {
  key: string;
  of: (peers: PeerStanding) => MultipleStanding;
  unit?: string;
}[];

/**
 * A listing's multiples beside the median of its industry's other listings, as its exchanges work
 * them out. Nothing shows for a listing they class in no industry, as a fund.
 */
export function PeerMultiples({ symbol }: { symbol: SymbolRef }) {
  const { t, i18n } = useTranslation();
  const { indicator, percent } = numberFormats(i18n.language);
  const { data, error, refetch } = useQuery(peersQuery(symbol));

  if (error)
    return <SectionLoadError error={error} onRetry={() => void refetch()} />;

  if (!data) return null;

  const shown = (value: number | null, unit = "") =>
    value === null ? "–" : `${indicator.format(value)}${unit}`;

  return (
    <Section
      title={t("fundamentals.peers.title")}
      description={t("fundamentals.peers.description", {
        industry: data.industry.name,
        listings: data.listings,
        date: data.asOf,
      })}>
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content
            aria-label={t("fundamentals.peers.title")}
            className="whitespace-nowrap">
            <Table.Header>
              <Table.Column isRowHeader>
                {t("fundamentals.peers.multiple")}
              </Table.Column>
              <Table.Column className={NUMBER}>{symbol.symbol}</Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.peers.median")}
              </Table.Column>
              <Table.Column className={NUMBER}>
                {t("fundamentals.peers.above")}
              </Table.Column>
            </Table.Header>
            <Table.Body>
              {MULTIPLES.map(({ key, of, ...rest }) => {
                const { value, median, above, peers } = of(data);
                const unit = "unit" in rest ? rest.unit : undefined;

                return (
                  <Table.Row key={key} id={key}>
                    <Table.Cell>{t(`fundamentals.peers.${key}`)}</Table.Cell>
                    <Table.Cell className={NUMBER}>
                      {shown(value, unit)}
                    </Table.Cell>
                    <Table.Cell className={NUMBER}>
                      {shown(median, unit)}
                    </Table.Cell>
                    <Table.Cell className={NUMBER}>
                      {above === null
                        ? "–"
                        : t("fundamentals.peers.above-share", {
                            share: percent.format(above),
                            peers,
                          })}
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
    </Section>
  );
}
