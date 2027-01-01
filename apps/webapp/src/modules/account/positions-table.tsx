import { useLayoutEffect, useRef, useState } from "react";

import { Button, ButtonGroup, Table } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type { Position } from "@solyx/core/order";
import { exitWatched } from "@solyx/core/order-desk";

import { numberFormats } from "../market/number-formats.ts";
import { proposalsQuery } from "../proposals/proposals-query.ts";
import { useOpenSale } from "../proposals/show-ticket.ts";
import { TicketTab } from "../proposals/ticket-store.ts";

import { ListingLink } from "./listing-link.tsx";
import {
  PositionAverage,
  PositionGain,
  PositionLast,
  PositionReturn,
} from "./position-figures.tsx";

/** The stops and targets the broker watches on the listing, each as stop / target. */
export function WatchedExits({ symbol }: { symbol: SymbolRef }) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  const { data, isError } = useQuery({
    ...proposalsQuery(),
    select: (proposals) =>
      proposals.filter(
        (proposal) =>
          exitWatched(proposal) &&
          symbolKey(proposal.order.instrument) === symbolKey(symbol)
      ),
  });

  if (isError) {
    return <span className="text-muted">{t("account.exits-unknown")}</span>;
  }

  if (!data) return null;

  if (data.length === 0) return <span className="text-muted">–</span>;

  const price = (value: number | null) =>
    value === null ? "–" : format.price.format(value);

  return data
    .flatMap(({ exit }) =>
      exit ? [`${price(exit.stop)} / ${price(exit.target)}`] : []
    )
    .join(", ");
}

/** The shares of a holding a sale can draw on now. */
export const sellableOf = (position: Position) =>
  position.sellable ?? position.quantity;

/** Opens a sale or an exit of a holding in the order panel, for the user to finish. */
export function PositionActions({
  position,
  words,
  className,
}: {
  position: Position;
  /** Words alone, for a row of many. */
  words?: boolean;
  className: string;
}) {
  const { t } = useTranslation();
  const openSale = useOpenSale();

  const open = (tab: TicketTab) =>
    openSale(position.instrument, sellableOf(position), tab);

  return (
    <ButtonGroup
      size="sm"
      variant={words ? "ghost" : "tertiary"}
      className={className}>
      <Button onPress={() => open(TicketTab.Order)}>{t("account.sell")}</Button>
      <Button onPress={() => open(TicketTab.Exit)}>
        {t("account.set-exit")}
      </Button>
    </ButtonGroup>
  );
}

/** A holding marked at its last price, with a sale or an exit of it a click away. */
function HoldingRow({ position }: { position: Position }) {
  const { t } = useTranslation();
  const { instrument: symbol } = position;

  return (
    <li className="flex flex-col gap-1 py-2.5 text-sm">
      <div className="flex items-baseline gap-3">
        <div className="min-w-0 flex-1">
          <ListingLink symbol={symbol} />
        </div>
        <span className="shrink-0 font-medium tabular-nums">
          <PositionGain symbol={symbol} position={position} />
        </span>
      </div>
      <div className="flex items-baseline gap-3 text-xs text-muted tabular-nums">
        <span className="min-w-0 flex-1">
          {t("order-form.count.shares", { count: position.quantity })}
          {" · "}
          {t("account.avg-price")} <PositionAverage position={position} />
          {" · "}
          {t("account.last")} <PositionLast symbol={symbol} />
        </span>
        <span className="shrink-0">
          <PositionReturn symbol={symbol} position={position} />
        </span>
      </div>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 text-xs text-muted tabular-nums">
          {t("account.exits")} <WatchedExits symbol={symbol} />
        </span>
        <PositionActions
          words
          position={position}
          className="-mr-2.5 shrink-0"
        />
      </div>
    </li>
  );
}

/** What the account holds, as rows where a table would not fit, keeping actions in reach. */
export function PositionsTable({ positions }: { positions: Position[] }) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);

  useLayoutEffect(() => {
    const element = container.current;

    if (!element) return;

    const observer = new ResizeObserver(([entry]) => {
      setCompact(entry.contentRect.width < 760);
    });

    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  return (
    <div ref={container}>
      {positions.length === 0 ? (
        <p className="text-sm text-muted">{t("account.no-positions")}</p>
      ) : compact ? (
        <ul aria-label={t("account.positions")}>
          {positions.map((position) => (
            <HoldingRow
              key={symbolKey(position.instrument)}
              position={position}
            />
          ))}
        </ul>
      ) : (
        <PositionGrid positions={positions} />
      )}
    </div>
  );
}

/** What the account holds, marked at each listing's last price, with a sale or an exit a click away. */
function PositionGrid({ positions }: { positions: Position[] }) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  return (
    <Table
      variant="secondary"
      className="[&_:is(td,th)]:px-1.5 [&_:is(td,th):first-child]:ps-0 [&_:is(td,th):last-child]:pe-0 [&_th]:min-w-0">
      <Table.ScrollContainer>
        <Table.Content aria-label={t("account.positions")}>
          <Table.Header>
            <Table.Column isRowHeader className="w-34">
              {t("account.symbol")}
            </Table.Column>
            <Table.Column className="text-right">
              {t("account.shares")}
            </Table.Column>
            <Table.Column className="text-right">
              {t("account.avg-price")}
            </Table.Column>
            <Table.Column className="text-right">
              {t("account.last")}
            </Table.Column>
            <Table.Column className="text-right">
              {t("account.unrealized-gain")}
            </Table.Column>
            <Table.Column className="text-right">
              {t("account.return")}
            </Table.Column>
            <Table.Column className="text-right">
              {t("account.exits")}
            </Table.Column>
            <Table.Column>
              <span className="sr-only">{t("account.actions")}</span>
            </Table.Column>
          </Table.Header>
          <Table.Body>
            <Table.Collection items={positions}>
              {(position) => {
                const { instrument: symbol } = position;

                return (
                  <Table.Row id={symbolKey(symbol)}>
                    <Table.Cell>
                      <ListingLink symbol={symbol} />
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      {format.price.format(position.quantity)}
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      <PositionAverage position={position} />
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      <PositionLast symbol={symbol} />
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      <PositionGain symbol={symbol} position={position} />
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      <PositionReturn symbol={symbol} position={position} />
                    </Table.Cell>
                    <Table.Cell className="text-right tabular-nums">
                      <WatchedExits symbol={symbol} />
                    </Table.Cell>
                    <Table.Cell>
                      <PositionActions
                        words
                        position={position}
                        className="-mr-2.5 ml-auto flex w-fit"
                      />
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
