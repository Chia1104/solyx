import { Table } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { SymbolRef } from "@solyx/core/market";

import { Section } from "../../components/section.tsx";

import {
  companyProfileQuery,
  industryQuery,
  revenueMixQuery,
} from "./fundamentals-query.ts";

/** Where each part of a company's view came from and the day it is of, for the parts that read. */
export function CompanySources({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const { data: profile } = useQuery(companyProfileQuery(symbol));
  const { data: mix } = useQuery(revenueMixQuery(symbol));
  const { data: standing } = useQuery(industryQuery(symbol));

  const parts = [
    profile && {
      id: "profile",
      title: t("fundamentals.company.profile"),
      source: t(`fundamentals.sources.of.profile.${symbol.market}`),
      asOf: profile.asOf,
    },
    mix && {
      id: "mix",
      title: t("fundamentals.mix.title"),
      source: t("fundamentals.sources.of.mix"),
      asOf:
        mix.reportedOn === null
          ? mix.periodEnd
          : t("fundamentals.sources.reported", {
              period: mix.periodEnd,
              date: mix.reportedOn,
            }),
    },
    standing && {
      id: "industry",
      title: t("fundamentals.industry.title"),
      source: t(`fundamentals.sources.of.industry.${symbol.market}`),
      asOf: [standing.session?.date, standing.revenueMonth]
        .filter(Boolean)
        .join(" · "),
    },
  ].filter((part) => part !== null && part !== undefined);

  if (parts.length === 0) return null;

  return (
    <Section title={t("fundamentals.sources.title")}>
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content aria-label={t("fundamentals.sources.title")}>
            <Table.Header>
              <Table.Column isRowHeader>
                {t("fundamentals.sources.part")}
              </Table.Column>
              <Table.Column>{t("fundamentals.sources.source")}</Table.Column>
              <Table.Column>{t("fundamentals.sources.as-of")}</Table.Column>
            </Table.Header>
            <Table.Body>
              {parts.map(({ id, title, source, asOf }) => (
                <Table.Row key={id} id={id}>
                  <Table.Cell>{title}</Table.Cell>
                  <Table.Cell>{source}</Table.Cell>
                  <Table.Cell className="tabular-nums">{asOf}</Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
    </Section>
  );
}
