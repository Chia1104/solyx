import { Table } from "@heroui/react";
import { useTranslation } from "react-i18next";

import type { RevenueMix as Mix, RevenuePart } from "@solyx/core/company";
import { quarterOf } from "@solyx/core/fundamentals";

import { WashBar } from "../../components/wash-bar.tsx";
import { LINE_COLORS } from "../market/chart-palette.ts";
import { numberFormats } from "../market/number-formats.ts";

import { TILE_GRID, Tile, useTrendText } from "./trend-tile.tsx";

const NUMBER = "text-end tabular-nums";

/** Each segment's revenue over the newest quarters, one that a quarter did not report by left empty there. */
function Segments({ segments, quarters }: Pick<Mix, "segments" | "quarters">) {
  const { t, i18n } = useTranslation();
  const { compactAmount, percent } = numberFormats(i18n.language);
  const { titled, onYear } = useTrendText();

  return (
    <div className={TILE_GRID}>
      {segments.map(({ name, revenue, share, onYear: change }) => (
        <Tile
          key={name}
          label={name}
          figure={compactAmount.format(revenue)}
          note={`${share === null ? "–" : percent.format(share)}${onYear(change) ?? ""}`}
          marks={quarters.map(({ periodEnd, parts }) => {
            const period = t(
              "fundamentals.trends.quarter",
              quarterOf(periodEnd)
            );

            const part = parts.find((each) => each.name === name);

            return {
              key: period,
              figure: part?.revenue ?? null,
              title: titled(
                period,
                part
                  ? `${compactAmount.format(part.revenue)}${part.share === null ? "" : ` · ${percent.format(part.share)}`}`
                  : "–"
              ),
            };
          })}
        />
      ))}
    </div>
  );
}

function Regions({ regions }: { regions: readonly RevenuePart[] }) {
  const { t, i18n } = useTranslation();

  const { compactAmount, percent, percentChange } = numberFormats(
    i18n.language
  );

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={t("fundamentals.mix.regions")}>
          <Table.Header>
            <Table.Column isRowHeader>
              {t("fundamentals.mix.region")}
            </Table.Column>
            <Table.Column className={NUMBER}>
              {t("fundamentals.mix.revenue")}
            </Table.Column>
            <Table.Column className={NUMBER}>
              {t("fundamentals.mix.on-year")}
            </Table.Column>
            <Table.Column className="w-2/5">
              {t("fundamentals.mix.share")}
            </Table.Column>
          </Table.Header>
          <Table.Body>
            {regions.map(({ name, revenue, share, onYear }) => (
              <Table.Row key={name} id={name}>
                <Table.Cell>{name}</Table.Cell>
                <Table.Cell className={NUMBER}>
                  {compactAmount.format(revenue)}
                </Table.Cell>
                <Table.Cell className={NUMBER}>
                  {onYear === null ? "–" : percentChange.format(onYear)}
                </Table.Cell>
                <Table.Cell className="relative tabular-nums">
                  {share === null ? null : (
                    <WashBar
                      share={share}
                      color={LINE_COLORS.volume}
                      className="inset-y-1.5"
                    />
                  )}
                  <span className="relative">
                    {share === null ? "–" : percent.format(share)}
                  </span>
                </Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

/** A quarter's revenue by the segments the company reports, each over the quarters before it, and by where it came from. */
export function RevenueMix({ mix }: { mix: Mix }) {
  const { t, i18n } = useTranslation();
  const { compactAmount } = numberFormats(i18n.language);

  return (
    <div className="flex flex-col gap-5">
      <p className="flex flex-wrap items-baseline gap-x-3 tabular-nums">
        <span className="text-2xl font-semibold">
          {compactAmount.format(mix.revenue)} {mix.currency}
        </span>
        <span className="text-xs text-muted">
          {t("fundamentals.mix.period", { date: mix.periodEnd })}
        </span>
      </p>
      <Segments segments={mix.segments} quarters={mix.quarters} />
      {mix.regions.length > 0 ? <Regions regions={mix.regions} /> : null}
    </div>
  );
}
