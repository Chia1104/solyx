import type { ReactNode } from "react";

import { buttonVariants } from "@heroui/styles";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { BrokerMode } from "@solyx/core/broker";
import { Market } from "@solyx/core/market";

import { orpc } from "../../app/rpc.ts";
import { SettingsList, SettingsRow } from "../settings/settings-list.tsx";
import {
  agentSettingsQuery,
  decisionsSettingsQuery,
  useMarketSources,
  webSearchSettingsQuery,
} from "../settings/settings-query.ts";
import { useSetupState } from "../settings/setup-state.ts";

import { OnboardingStep } from "./onboarding-step.ts";

/** One step's outcome: that it works, or the way back to it. */
function StepRow({
  step,
  label,
  description,
  ready,
}: {
  step: OnboardingStep;
  label: string;
  description: ReactNode;
  ready: boolean | undefined;
}) {
  const { t } = useTranslation();

  return (
    <SettingsRow
      label={label}
      description={description}
      value={ready ? t("onboarding.done.ready") : null}
      actions={
        ready === false ? (
          <Link
            to="/onboarding"
            search={{ step }}
            replace
            aria-label={t("onboarding.done.set-up-step", { step: label })}
            className={buttonVariants({ size: "sm", variant: "secondary" })}>
            {t("onboarding.done.set-up")}
          </Link>
        ) : null
      }
    />
  );
}

/** What first-run setup left in place, so the last step says what works and leads back to the rest. */
export function SetupSummary() {
  const { t } = useTranslation();
  const ready = useSetupState();
  const { data: markets } = useMarketSources();
  const { data: agent } = useQuery(agentSettingsQuery());
  const { data: webSearch } = useQuery(webSearchSettingsQuery());
  const { data: decisions } = useQuery(decisionsSettingsQuery());
  const { data: account } = useQuery(orpc.account.summary.queryOptions());

  const source = markets?.[Market.TW];

  const model = agent?.models.find(
    (option) => option.provider === agent.provider && option.id === agent.model
  );

  return (
    <SettingsList>
      <StepRow
        step={OnboardingStep.MarketData}
        label={t("onboarding.done.market-data")}
        description={
          source ? t(`settings.market-data.sources.${source.source}`) : null
        }
        ready={ready.marketData}
      />
      <StepRow
        step={OnboardingStep.Agent}
        label={t("onboarding.done.agent")}
        description={model?.name}
        ready={ready.agent}
      />
      <StepRow
        step={OnboardingStep.WebSearch}
        label={t("onboarding.done.web-search")}
        description={
          webSearch
            ? t(`settings.web-search.providers.${webSearch.provider}`)
            : null
        }
        ready={ready.webSearch}
      />
      <StepRow
        step={OnboardingStep.Decisions}
        label={t("onboarding.done.decisions")}
        description={
          decisions
            ? t(`settings.decisions.providers.${decisions.provider}`)
            : null
        }
        ready={ready.decisions}
      />
      <SettingsRow
        label={t("onboarding.done.trading")}
        description={
          account?.brokerMode === BrokerMode.Paper
            ? t("onboarding.done.paper-note")
            : null
        }
        value={account ? t(`broker-mode.${account.brokerMode}`) : null}
      />
    </SettingsList>
  );
}
