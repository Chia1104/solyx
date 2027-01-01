import { Button } from "@heroui/react";
import { detectPlatform } from "@tanstack/react-hotkeys";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { AppLocation } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { SectionLoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { Section } from "../../components/section.tsx";
import { CrashReportRow } from "../crash-reports/crash-report-row.tsx";
import { UpdateRows } from "../updates/update-rows.tsx";

import { LegalRow } from "./legal-links.tsx";
import { SettingsList, SettingsRow } from "./settings-list.tsx";
import { aboutQuery } from "./settings-query.ts";

// Matches the license in the repository's root package.json.
const LICENSE = "AGPL-3.0-or-later";

export function AboutSettings() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(aboutQuery());

  const reveal = useMutation(orpc.settings.reveal.mutationOptions());

  if (error) {
    return <SectionLoadError error={error} onRetry={() => void refetch()} />;
  }

  if (!data) return <LoadingState />;

  const revealButton = (location: AppLocation) => (
    <Button
      size="sm"
      variant="secondary"
      onPress={() => reveal.mutate(location)}>
      {detectPlatform() === "mac"
        ? t("settings.about.reveal-mac")
        : t("settings.about.reveal")}
    </Button>
  );

  return (
    <>
      <Section
        title={data.name}
        description={
          <span className="flex items-center gap-2">
            {t("settings.about.version", { version: data.version })}
            {data.packaged ? null : (
              <span className="well px-1.5 text-xs text-foreground">
                {t("settings.about.development")}
              </span>
            )}
          </span>
        }>
        <SettingsList>
          <UpdateRows />
          <CrashReportRow />
          <SettingsRow
            label={t("settings.about.data")}
            description={t("settings.about.data-hint")}
            value={
              <span title={data.locations[AppLocation.Data]}>
                {data.locations[AppLocation.Data]}
              </span>
            }
            actions={revealButton(AppLocation.Data)}
          />
          <SettingsRow
            label={t("settings.about.config")}
            description={t("settings.about.config-hint")}
            value={
              <span title={data.locations[AppLocation.Config]}>
                {data.locations[AppLocation.Config]}
              </span>
            }
            actions={revealButton(AppLocation.Config)}
          />
          <LegalRow />
        </SettingsList>
        {reveal.error ? (
          <ErrorAlert
            title={t("common.error-title")}
            description={reveal.error.message}
          />
        ) : null}
      </Section>
      <Section title={t("settings.about.system")}>
        <SettingsList>
          <SettingsRow label={t("settings.about.os")} value={data.os} />
          <SettingsRow
            label={t("settings.about.electron")}
            value={data.electron}
          />
          <SettingsRow
            label={t("settings.about.chromium")}
            value={data.chromium}
          />
          <SettingsRow label={t("settings.about.node")} value={data.node} />
          <SettingsRow label={t("settings.about.license")} value={LICENSE} />
        </SettingsList>
      </Section>
    </>
  );
}
