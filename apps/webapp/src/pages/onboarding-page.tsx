import type { ReactNode } from "react";

import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Section } from "../components/section.tsx";
import { CrashReportSection } from "../modules/crash-reports/crash-report-row.tsx";
import { OnboardingFlow } from "../modules/onboarding/onboarding-flow.tsx";
import {
  ONBOARDING_STEPS,
  OPTIONAL_STEPS,
  OnboardingStep,
} from "../modules/onboarding/onboarding-step.ts";
import { SetupSummary } from "../modules/onboarding/setup-summary.tsx";
import { AgentSettings } from "../modules/settings/agent-settings.tsx";
import { DecisionsSettings } from "../modules/settings/decisions-settings.tsx";
import { LanguageRow } from "../modules/settings/language-select.tsx";
import { LegalSection } from "../modules/settings/legal-links.tsx";
import { MarketDataSettings } from "../modules/settings/market-data-settings.tsx";
import { NewsSettings } from "../modules/settings/news-settings.tsx";
import { PriceColorsRow } from "../modules/settings/price-colors-select.tsx";
import { SettingsList } from "../modules/settings/settings-list.tsx";
import { useSetupState } from "../modules/settings/setup-state.ts";
import { ThemeRow } from "../modules/settings/theme-select.tsx";
import { WebSearchSettings } from "../modules/settings/web-search-settings.tsx";

const route = getRouteApi("/onboarding");

export function OnboardingPage() {
  const { t } = useTranslation();
  const { step } = route.useSearch();
  const ready = useSetupState();

  const complete: Record<OnboardingStep, boolean> = {
    [OnboardingStep.Welcome]: true,
    [OnboardingStep.MarketData]: ready.marketData === true,
    [OnboardingStep.Agent]: ready.agent === true,
    [OnboardingStep.WebSearch]: ready.webSearch === true,
    [OnboardingStep.Decisions]: ready.decisions === true,
    [OnboardingStep.Done]: true,
  };

  // An optional step left out keeps nothing from working.
  const missing = ONBOARDING_STEPS.filter(
    (each) => !complete[each] && !OPTIONAL_STEPS.includes(each)
  ).length;

  const title =
    step === OnboardingStep.Welcome
      ? t("onboarding.welcome.title")
      : step !== OnboardingStep.Done
        ? t(`onboarding.steps.${step}`)
        : missing === 0
          ? t("onboarding.done.title")
          : t("onboarding.done.title-missing", { count: missing });

  const content: Record<OnboardingStep, ReactNode> = {
    [OnboardingStep.Welcome]: (
      <>
        <Section
          aria-label={t("onboarding.welcome.title")}
          description={t("onboarding.welcome.description")}>
          <SettingsList>
            <LanguageRow />
            <ThemeRow />
            <PriceColorsRow />
          </SettingsList>
        </Section>
        <CrashReportSection />
        <LegalSection />
      </>
    ),
    [OnboardingStep.MarketData]: <MarketDataSettings fubonInPlace />,
    [OnboardingStep.Agent]: <AgentSettings providersOnly />,
    [OnboardingStep.WebSearch]: (
      <>
        <WebSearchSettings />
        <NewsSettings />
      </>
    ),
    [OnboardingStep.Decisions]: <DecisionsSettings />,
    [OnboardingStep.Done]: (
      <Section
        aria-label={title}
        description={t(
          missing === 0
            ? "onboarding.done.description"
            : "onboarding.done.description-missing"
        )}>
        <SetupSummary />
      </Section>
    ),
  };

  return (
    <OnboardingFlow step={step} title={title} complete={complete}>
      {content[step]}
    </OnboardingFlow>
  );
}
