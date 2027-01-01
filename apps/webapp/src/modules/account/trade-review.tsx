import { Table } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { currencyOf } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import { recordsByStance } from "@solyx/core/review";
import type {
  CurrencyRecord,
  RoundTrip,
  TradeRecord,
} from "@solyx/core/review";

import { orpc } from "../../app/rpc.ts";
import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { Section } from "../../components/section.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { RealizedTrend } from "./realized-trend.tsx";

/** One currency's round trips: how they added up, then all of them and by the stance of the report each was opened under. */
function RecordTable({
  record: { currency, all, stances },
  trips,
}: {
  record: CurrencyRecord;
  /** The currency's own, oldest first. */
  trips: readonly RoundTrip[];
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  const amount = (value: number | null) =>
    value === null ? "—" : format.signedAmount.format(value);

  const rows: { id: string; label: string; record: TradeRecord }[] = [
    { id: "all", label: t("review.all"), record: all },
    ...stances.map(({ stance, record }) => ({
      id: stance ?? "none",
      label:
        stance === null
          ? t("review.no-report")
          : t(`research.stance.${stance}`),
      record,
    })),
  ];

  return (
    <div className="flex flex-col gap-2">
      {trips.length > 0 ? (
        <RealizedTrend trips={trips} market={trips[0].instrument.market} />
      ) : null}
      <Table variant="secondary">
        <Table.ScrollContainer>
          <Table.Content aria-label={t("review.table", { currency })}>
            <Table.Header>
              <Table.Column isRowHeader>
                {t("review.stance", { currency })}
              </Table.Column>
              <Table.Column>{t("review.trips")}</Table.Column>
              <Table.Column>{t("review.win-rate")}</Table.Column>
              <Table.Column>{t("review.average-win")}</Table.Column>
              <Table.Column>{t("review.average-loss")}</Table.Column>
              <Table.Column>{t("review.payoff-ratio")}</Table.Column>
              <Table.Column>{t("review.realized")}</Table.Column>
            </Table.Header>
            <Table.Body>
              <Table.Collection items={rows}>
                {({ id, label, record }) => (
                  <Table.Row id={id}>
                    <Table.Cell>{label}</Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {record.trips}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {record.winRate === null
                        ? "—"
                        : format.percent.format(record.winRate)}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {amount(record.averageWin)}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {amount(record.averageLoss)}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {record.payoffRatio === null
                        ? "—"
                        : format.indicator.format(record.payoffRatio)}
                    </Table.Cell>
                    <Table.Cell className="tabular-nums">
                      {amount(record.realized)}
                    </Table.Cell>
                  </Table.Row>
                )}
              </Table.Collection>
            </Table.Body>
          </Table.Content>
        </Table.ScrollContainer>
      </Table>
      {all.unreckoned > 0 && (
        <p className="text-xs text-muted">
          {t("review.unreckoned", { count: all.unreckoned })}
        </p>
      )}
    </div>
  );
}

/** How the account's closed round trips went, only `market`'s where one is picked, by the research they were opened under. */
export function TradeReview({ market }: { market: Market | null }) {
  const { t } = useTranslation();

  const { data, error, refetch } = useQuery({
    ...orpc.account.roundTrips.queryOptions(),
    select: (trips) =>
      market
        ? trips.filter(({ instrument }) => instrument.market === market)
        : trips,
  });

  const records = data && recordsByStance(data);

  return (
    <Section
      title={t("review.title")}
      description={records?.length ? t("review.description") : undefined}>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : !records ? (
        <LoadingState />
      ) : records.length === 0 ? (
        <p className="text-sm text-muted">{t("review.empty")}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {records.map((record) => (
            <RecordTable
              key={record.currency}
              record={record}
              trips={data.filter(
                ({ instrument }) =>
                  currencyOf(instrument.market) === record.currency
              )}
            />
          ))}
        </div>
      )}
    </Section>
  );
}
