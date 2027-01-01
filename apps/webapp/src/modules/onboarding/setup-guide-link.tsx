import { buttonVariants } from "@heroui/styles";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { SettingsRow } from "../settings/settings-list.tsx";

import { OnboardingStep } from "./onboarding-step.ts";

/** Opens first-run setup again from the start. */
export function SetupGuideRow() {
  const { t } = useTranslation();

  return (
    <SettingsRow
      label={t("onboarding.restart.label")}
      description={t("onboarding.restart.description")}
      actions={
        <Link
          to="/onboarding"
          search={{ step: OnboardingStep.Welcome }}
          className={buttonVariants({ size: "sm", variant: "secondary" })}>
          {t("onboarding.restart.action")}
        </Link>
      }
    />
  );
}
