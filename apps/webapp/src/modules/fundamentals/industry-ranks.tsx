import { Table, cn } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { RankedFigure } from "@solyx/core/company";
import type { IndustryPeer, IndustryStanding } from "@solyx/core/company";
import type { SymbolRef } from "@solyx/core/market";

import { numberFormats } from "../market/number-formats.ts";
import { useDirectionColors } from "../market/price-colors.ts";
import { directionOf } from "../market/quote-figures.tsx";

const NUMBER = "text-end tabular-nums";

const AMOUNTS: ReadonlySet<RankedFigure> = new Set([
  RankedFigure.MarketValue,
  RankedFigure.NetIncome,
  RankedFigure.MonthlyRevenue,
]);

/** A company's place by each figure among those of its industry that have it. */
export function IndustryRanks({
  standing: { ranks, revenueMonth },
}: {
  standing: IndustryStanding;
}) {
  const { t, i18n } = useTranslation();

  const { compactAmount, fineShare, percentChange } = numberFormats(
    i18n.language
  );

  const shown = (figure: RankedFigure, value: number | null) => {
    if (value === null) return "–";

    if (AMOUNTS.has(figure)) return compactAmount.format(value);

    return (
      figure === RankedFigure.RevenueGrowth ? percentChange : fineShare
    ).format(value);
  };

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content
          aria-label={t("fundamentals.industry.title")}
          className="whitespace-nowrap">
          <Table.Header>
            <Table.Column isRowHeader>
              {t("fundamentals.industry.figure")}
            </Table.Column>
            <Table.Column className={NUMBER}>
              {t("fundamentals.industry.value")}
            </Table.Column>
            <Table.Column className={NUMBER}>
              {t("fundamentals.industry.place")}
            </Table.Column>
          </Table.Header>
          <Table.Body>
            {ranks.map(({ figure, value, place, of }) => (
              <Table.Row key={figure} id={figure}>
                <Table.Cell>
                  {t(`fundamentals.industry.figures.${figure}`, {
                    month: revenueMonth,
                  })}
                </Table.Cell>
                <Table.Cell className={NUMBER}>
                  {shown(figure, value)}
                </Table.Cell>
                <Table.Cell className={NUMBER}>
                  {place === null ? "–" : `${place} / ${of}`}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

/** An industry's largest companies by market value, each opening its own company view, and the listing itself among them or under them. */
export function IndustryPeers({
  symbol: { market, symbol },
  peers,
}: {
  symbol: SymbolRef;
  peers: readonly IndustryPeer[];
}) {
  const { t, i18n } = useTranslation();
  const { compactAmount, quotePercentChange } = numberFormats(i18n.language);
  const direction = useDirectionColors(market);

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content
          aria-label={t("fundamentals.industry.largest")}
          className="whitespace-nowrap">
          <Table.Header>
            <Table.Column className={NUMBER}>
              {t("fundamentals.industry.place")}
            </Table.Column>
            <Table.Column isRowHeader>
              {t("fundamentals.industry.company")}
            </Table.Column>
            <Table.Column className={NUMBER}>
              {t("fundamentals.industry.figures.market-value")}
            </Table.Column>
            <Table.Column className={NUMBER}>
              {t("fundamentals.industry.move")}
            </Table.Column>
          </Table.Header>
          <Table.Body>
            {peers.map((peer) => (
              <Table.Row key={peer.symbol} id={peer.symbol}>
                <Table.Cell className={NUMBER}>{peer.place}</Table.Cell>
                <Table.Cell>
                  <Link
                    to="/symbol/$market/$symbol"
                    params={{ market, symbol: peer.symbol }}
                    search={true}
                    className={cn(
                      "hover:underline",
                      peer.symbol === symbol && "font-semibold"
                    )}>
                    {peer.symbol}{" "}
                    <span className="text-muted">{peer.name}</span>
                  </Link>
                </Table.Cell>
                <Table.Cell className={NUMBER}>
                  {compactAmount.format(peer.marketValue)}
                </Table.Cell>
                <Table.Cell
                  className={cn(
                    NUMBER,
                    directionOf(direction, peer.percent ?? 0)?.text
                  )}>
                  {peer.percent === null
                    ? "–"
                    : quotePercentChange.format(peer.percent)}
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}
