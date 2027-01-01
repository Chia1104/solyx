import { Table } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Currency, Market } from "@solyx/core/market";
import { TW_SECTOR_INDICES } from "@solyx/core/sectors";
import type { SectorMovers as Movers, TwSector } from "@solyx/core/sectors";

import { Loaded } from "../../components/loaded.tsx";
import { OptionSelect } from "../../components/option-select.tsx";
import { WashBar } from "../../components/wash-bar.tsx";
import { sectorMoversQuery } from "../fundamentals/fundamentals-query.ts";

import { ListingName } from "./listing-name.tsx";
import { numberFormats } from "./number-formats.ts";
import { useDirectionColors } from "./price-colors.ts";
import { directionOf } from "./quote-figures.tsx";

/**
 * The companies that moved one sector's market value most, the rest in one row. Each part of the
 * move lies on a bar against the largest part shown, in its direction's colour.
 */
function MoversTable({ movers }: { movers: Movers }) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const direction = useDirectionColors(Market.TW);

  // A company's part of the sector's move, in points of its market value, which add up to the move.
  const contribution = (value: number) =>
    format.quotePercentChange.format(value / movers.marketValue);

  const rows = [
    ...movers.movers.map((mover) => ({ id: mover.symbol, mover, rest: null })),
    ...(movers.rest.companies > 0
      ? [{ id: "rest", mover: null, rest: movers.rest }]
      : []),
  ];

  const largest = Math.max(
    ...rows.map(({ mover, rest }) =>
      Math.abs(mover?.valueChange ?? rest?.valueChange ?? 0)
    )
  );

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={t("heat-map.movers.title")}>
          <Table.Header>
            <Table.Column isRowHeader>
              {t("heat-map.movers.symbol")}
            </Table.Column>
            <Table.Column>{t("heat-map.movers.percent")}</Table.Column>
            <Table.Column>{t("heat-map.movers.value-change")}</Table.Column>
            {/* Wide enough that the bars under the figures can tell the smaller parts apart. */}
            <Table.Column className="w-2/5">
              {t("heat-map.movers.contribution")}
            </Table.Column>
          </Table.Header>
          <Table.Body>
            <Table.Collection items={rows}>
              {({ id, mover, rest }) => {
                const valueChange =
                  mover?.valueChange ?? rest?.valueChange ?? 0;

                const color = directionOf(direction, valueChange)?.solid;

                return (
                  <Table.Row id={id}>
                    <Table.Cell>
                      {mover ? (
                        <Link
                          to="/symbol/$market/$symbol"
                          params={{ market: Market.TW, symbol: mover.symbol }}
                          className="flex min-w-0 items-baseline gap-1.5 hover:underline">
                          <span className="shrink-0 font-medium">
                            {mover.symbol}
                          </span>
                          <ListingName
                            symbol={{ market: Market.TW, symbol: mover.symbol }}
                          />
                        </Link>
                      ) : (
                        <span className="text-muted">
                          {t("heat-map.movers.rest", {
                            count: rest?.companies ?? 0,
                          })}
                        </span>
                      )}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {mover
                        ? format.quotePercentChange.format(mover.percent)
                        : ""}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {format.signedCompactAmount.format(valueChange)}
                    </Table.Cell>
                    <Table.Cell className="relative tabular-nums">
                      {color ? (
                        <WashBar
                          share={Math.abs(valueChange) / largest}
                          color={color}
                          className="inset-y-1.5"
                        />
                      ) : null}
                      <span className="relative">
                        {contribution(valueChange)}
                      </span>
                    </Table.Cell>
                  </Table.Row>
                );
              }}
            </Table.Collection>
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

/** Which companies moved a sector over the exchange's last session, and picking another. */
export function SectorMovers({
  sector,
  onPick,
}: {
  sector: TwSector;
  onPick: (sector: TwSector) => void;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);
  const query = useQuery(sectorMoversQuery(sector));

  return (
    <div className="flex flex-col gap-3">
      <div className="max-w-60">
        <OptionSelect
          label={t("heat-map.movers.sector")}
          value={sector}
          options={TW_SECTOR_INDICES.map((index) => ({
            id: index.sector,
            label: t(`sectors.names.${index.sector}`),
          }))}
          onChange={onPick}
        />
      </div>
      <Loaded query={query}>
        {(movers) =>
          movers ? (
            <>
              <p className="text-xs text-muted tabular-nums">
                {t("heat-map.movers.summary", {
                  date: movers.date,
                  value: format.compactAmount.format(movers.marketValue),
                  currency: Currency.TWD,
                  change: format.signedCompactAmount.format(movers.valueChange),
                  percent: format.quotePercentChange.format(
                    movers.valueChange / movers.marketValue
                  ),
                })}
              </p>
              <MoversTable movers={movers} />
            </>
          ) : (
            <p className="text-sm text-muted">{t("heat-map.movers.none")}</p>
          )
        }
      </Loaded>
    </div>
  );
}
