import { useState } from "react";

import { Button, Input, TextField } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { BacktestMode } from "@solyx/api/backtests";
import type { StrategyEntry } from "@solyx/api/strategies";
import { Market, symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { strategyParams } from "@solyx/core/strategy";

import { inWindow } from "../../app/device.ts";
import { orpc } from "../../app/rpc.ts";
import { ArmedButton } from "../../components/armed-button.tsx";
import { EnumToggle } from "../../components/enum-toggle.tsx";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { DraftButton } from "../agent/draft-button.tsx";
import { ownRun } from "../backtests/backtest-form-values.ts";
import { useOpenBacktest } from "../backtests/backtest-history.tsx";
import { useFollowed } from "../watchlist/use-followed.ts";

// The listings offered as one press each, the rest typed.
const OFFERED_LISTINGS = 6;

/**
 * Runs an allowed strategy once at its initial numbers, on a listing the user holds or watches or
 * types with its market, in that listing's backtest panel, where its numbers and span can be changed.
 */
export function BacktestOn({ strategy }: { strategy: StrategyEntry }) {
  const { t } = useTranslation();
  const open = useOpenBacktest();
  const followed = useFollowed(null).symbols.slice(0, OFFERED_LISTINGS);
  const [typed, setTyped] = useState("");
  const [market, setMarket] = useState<Market>(Market.TW);

  const run = (symbol: SymbolRef) =>
    open({
      mode: BacktestMode.Run,
      setup: ownRun(symbol, {
        name: strategy.name,
        params: strategyParams(strategy, {}),
      }),
    });

  if (!strategy.allowed) {
    return (
      <p className="text-xs text-muted">
        {t("strategies.page.backtest-blocked")}
      </p>
    );
  }

  return (
    <form
      className="flex flex-wrap items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();

        const code = typed.trim().toUpperCase();

        if (code) run({ market, symbol: code });
      }}>
      <span className="text-xs text-muted">
        {t("strategies.page.backtest-on")}
      </span>
      {followed.map((symbol) => (
        <Button
          key={symbolKey(symbol)}
          size="sm"
          variant="tertiary"
          onPress={() => run(symbol)}>
          {symbol.symbol}
        </Button>
      ))}
      <TextField
        aria-label={t("strategies.page.backtest-code")}
        value={typed}
        onChange={setTyped}
        className="w-28">
        <Input placeholder={t("strategies.page.backtest-code")} />
      </TextField>
      <EnumToggle
        aria-label={t("order-form.market")}
        options={Object.values(Market)}
        value={market}
        labelOf={(option) => t(`market.${option}`)}
        onChange={setMarket}
      />
      <Button size="sm" variant="secondary" type="submit" isDisabled={!typed}>
        {t("strategies.page.backtest")}
      </Button>
    </form>
  );
}

/** Drafts a request to the agent to change `name`. */
export function ChangeWithAgent({ name }: { name: string }) {
  const { t } = useTranslation();

  return (
    <DraftButton
      label={t("strategies.page.change")}
      prompt={t("strategies.page.change-prompt", { name })}
    />
  );
}

/** Drafts the start of a request to the agent to write a strategy. */
export function WriteWithAgent() {
  const { t } = useTranslation();

  return (
    <DraftButton
      label={t("strategies.page.write")}
      prompt={t("strategies.page.write-prompt")}
    />
  );
}

/** Shows `name`'s folder, or the strategies folder for `null`, in the file manager; this computer's windows only. */
export function RevealStrategy({ name }: { name: string | null }) {
  const { t } = useTranslation();
  const reveal = useMutation(orpc.strategies.reveal.mutationOptions());

  if (!inWindow) return null;

  return (
    <>
      <Button
        size="sm"
        variant="tertiary"
        isPending={reveal.isPending}
        onPress={() => reveal.mutate(name)}>
        {t("strategies.page.reveal")}
      </Button>
      {reveal.error ? (
        <ErrorAlert
          title={t("strategies.page.reveal-failed")}
          description={reveal.error.message}
        />
      ) : null}
    </>
  );
}

/** Takes back every version of `strategy` allowed so far; this computer's windows only. */
export function RevokeStrategy({ strategy }: { strategy: StrategyEntry }) {
  const { t } = useTranslation();
  const revoke = useMutation(orpc.strategies.revoke.mutationOptions());

  if (!inWindow || strategy.approvals.length === 0) return null;

  return (
    <>
      <ArmedButton
        label={t("strategies.page.revoke")}
        confirm={t("strategies.page.revoke-confirm")}
        isPending={revoke.isPending}
        onConfirm={() => revoke.mutate(strategy.name)}
      />
      {revoke.error ? (
        <ErrorAlert
          title={t("strategies.page.revoke-failed")}
          description={revoke.error.message}
        />
      ) : null}
    </>
  );
}

/**
 * Moves `name`'s folder to the computer's trash and takes back every version allowed, then leaves
 * for the strategies page; this computer's windows only, and never the agent's.
 */
export function TrashStrategy({ name }: { name: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const trash = useMutation({
    ...orpc.strategies.trash.mutationOptions(),
    onSuccess: () => void navigate({ to: "/strategies" }),
  });

  if (!inWindow) return null;

  return (
    <>
      <ArmedButton
        label={t("strategies.page.trash")}
        confirm={t("strategies.page.trash-confirm")}
        isPending={trash.isPending}
        onConfirm={() => trash.mutate(name)}
      />
      {trash.error ? (
        <ErrorAlert
          title={t("strategies.page.trash-failed")}
          description={trash.error.message}
        />
      ) : null}
    </>
  );
}
