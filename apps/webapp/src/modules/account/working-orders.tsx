import { Button, EmptyState, Table } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { SignedActionKind } from "@solyx/api/devices";
import type { BrokerOrder } from "@solyx/core/broker";
import { symbolKey } from "@solyx/core/market";
import type { Market, SymbolRef } from "@solyx/core/market";

import { inWindow } from "../../app/device.ts";
import { client, orpc } from "../../app/rpc.ts";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { PaneSection } from "../../components/pane-section.tsx";
import { signAction, useCanTrade } from "../devices/device-signing.ts";
import { numberFormats } from "../market/number-formats.ts";
import { orderSummary } from "../proposals/order-summary.ts";

import { ListingLink } from "./listing-link.tsx";

/** Asks the broker to cancel one order; the account's orders then tell what came of it. */
function CancelButton({ id }: { id: string }) {
  const { t } = useTranslation();
  const canTrade = useCanTrade();

  const cancel = useMutation({
    mutationFn: async (order: string) =>
      inWindow
        ? client.account.cancel(order)
        : client.account.cancelSigned({
            id: order,
            assertion: await signAction({
              kind: SignedActionKind.CancelOrder,
              id: order,
            }),
          }),
  });

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        size="sm"
        variant="tertiary"
        isPending={cancel.isPending}
        isDisabled={!canTrade}
        onPress={() => cancel.mutate(id)}>
        {t("account.cancel")}
      </Button>
      {cancel.error ? (
        <ErrorAlert
          title={t("account.cancel-failed")}
          description={cancel.error.message}
        />
      ) : null}
    </div>
  );
}

/** The order as one line, a component so that a cached table row follows the language. */
function OrderSummary({ working: { order } }: { working: BrokerOrder }) {
  const { t, i18n } = useTranslation();

  return orderSummary(t, order, i18n.language);
}

/** The working orders that could not be read, said by name so that it never passes for having none. */
function WorkingOrdersError({
  error,
  onRetry,
}: {
  error: Error;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <ErrorAlert
      title={t("account.working-failed")}
      description={error.message}
      onRetry={onRetry}
    />
  );
}

/**
 * The day's orders that may still fill, wherever they were placed, of one listing where `symbol`
 * names it; none shows nothing unless `showEmpty` says so.
 */
export function WorkingOrders({
  symbol,
  market,
  showEmpty = false,
}: {
  symbol?: SymbolRef;
  /** The market whose orders it shows, where it keeps to one. */
  market?: Market | null;
  showEmpty?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  const { data, error, refetch } = useQuery({
    ...orpc.account.working.queryOptions(),
    select: (orders) =>
      orders.filter(
        ({ order: { instrument } }) =>
          (!symbol || symbolKey(instrument) === symbolKey(symbol)) &&
          (!market || instrument.market === market)
      ),
  });

  if (error) {
    return <WorkingOrdersError error={error} onRetry={() => void refetch()} />;
  }

  if (!data) return <LoadingState />;

  if (data.length === 0 && !showEmpty) return null;

  return (
    <Table variant="secondary">
      <Table.ScrollContainer>
        <Table.Content aria-label={t("account.working")}>
          <Table.Header>
            {symbol ? null : (
              <Table.Column isRowHeader>{t("account.symbol")}</Table.Column>
            )}
            <Table.Column isRowHeader={symbol !== undefined}>
              {t("account.order")}
            </Table.Column>
            <Table.Column>{t("account.filled")}</Table.Column>
            <Table.Column>
              <span className="sr-only">{t("account.cancel")}</span>
            </Table.Column>
          </Table.Header>
          <Table.Body
            renderEmptyState={() => (
              <EmptyState className="text-center">
                {t("account.no-working")}
              </EmptyState>
            )}>
            <Table.Collection items={data}>
              {(working) => (
                <Table.Row id={working.id}>
                  {symbol ? null : (
                    <Table.Cell>
                      <ListingLink symbol={working.order.instrument} />
                    </Table.Cell>
                  )}
                  <Table.Cell className="tabular-nums">
                    <OrderSummary working={working} />
                  </Table.Cell>
                  <Table.Cell className="tabular-nums">
                    {format.price.format(working.filled)}{" "}
                    <span className="text-xs text-muted">
                      {t(`account.order-status.${working.status}`)}
                    </span>
                  </Table.Cell>
                  <Table.Cell>
                    <CancelButton id={working.id} />
                  </Table.Cell>
                </Table.Row>
              )}
            </Table.Collection>
          </Table.Body>
        </Table.Content>
      </Table.ScrollContainer>
    </Table>
  );
}

/** The day's orders that may still fill, as a side pane's rows, each with its cancel. */
export function WorkingOrderList() {
  const { t, i18n } = useTranslation();
  const format = numberFormats(i18n.language);

  const { data, error, refetch } = useQuery(
    orpc.account.working.queryOptions()
  );

  return (
    <PaneSection title={t("account.working")} count={data?.length}>
      {error ? (
        <div className="px-4 pb-3">
          <WorkingOrdersError error={error} onRetry={() => void refetch()} />
        </div>
      ) : !data ? (
        <LoadingState />
      ) : data.length === 0 ? (
        <p className="px-4 pb-3 text-xs text-muted">
          {t("account.no-working")}
        </p>
      ) : (
        <ul className="flex flex-col">
          {data.map((working) => (
            <li
              key={working.id}
              className="flex items-start gap-3 px-4 py-2.5 text-sm">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <ListingLink symbol={working.order.instrument} />
                <span className="tabular-nums">
                  <OrderSummary working={working} />
                </span>
                <span className="text-xs text-muted tabular-nums">
                  {t("account.filled")} {format.price.format(working.filled)}
                  {" · "}
                  {t(`account.order-status.${working.status}`)}
                </span>
              </div>
              <CancelButton id={working.id} />
            </li>
          ))}
        </ul>
      )}
    </PaneSection>
  );
}
