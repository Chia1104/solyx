import type { ReactNode } from "react";

import { getRouteApi } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { SettingsSection } from "@solyx/api/settings-section";

import { Page } from "../components/page.tsx";
import { Section } from "../components/section.tsx";
import { SoughtPlaceContext } from "../components/sought.ts";
import { BackupSettings } from "../modules/backup/backup-settings.tsx";
import { DevicesSettings } from "../modules/devices/devices-settings.tsx";
import { MemorySettings } from "../modules/memory/memory-settings.tsx";
import { SetupGuideRow } from "../modules/onboarding/setup-guide-link.tsx";
import { CollectionList } from "../modules/schedules/collection-settings.tsx";
import { AboutSettings } from "../modules/settings/about-settings.tsx";
import { AgentSettings } from "../modules/settings/agent-settings.tsx";
import { AgentSkills } from "../modules/settings/agent-skills.tsx";
import { BrokerSettings } from "../modules/settings/broker-settings.tsx";
import { CodeExecutionSettings } from "../modules/settings/code-execution-settings.tsx";
import { CornerRadiusRow } from "../modules/settings/corner-radius.tsx";
import { DecisionsSettings } from "../modules/settings/decisions-settings.tsx";
import { EmbeddingsSettings } from "../modules/settings/embeddings-settings.tsx";
import { LanguageRow } from "../modules/settings/language-select.tsx";
import { MarketDataSettings } from "../modules/settings/market-data-settings.tsx";
import { McpSettings } from "../modules/settings/mcp-settings.tsx";
import { PaletteRow } from "../modules/settings/palette-picker.tsx";
import { PriceColorsRow } from "../modules/settings/price-colors-select.tsx";
import { SettingsList } from "../modules/settings/settings-list.tsx";
import { ThemeRow } from "../modules/settings/theme-select.tsx";
import { TimeZoneRow } from "../modules/settings/time-zone-select.tsx";
import { TradingSettings } from "../modules/settings/trading-settings.tsx";
import { WebSearchSettings } from "../modules/settings/web-search-settings.tsx";
import { WindowBackgroundRows } from "../modules/settings/window-background-select.tsx";
import { StorageSettings } from "../modules/storage/storage-settings.tsx";
import { TelemetrySettings } from "../modules/telemetry/telemetry-settings.tsx";
import { TraySettings } from "../modules/tray/tray-settings.tsx";

const route = getRouteApi("/settings");

export function SettingsPage() {
  const { t } = useTranslation();
  const { section, server } = route.useSearch();

  const content: Record<SettingsSection, ReactNode> = {
    [SettingsSection.General]: (
      <>
        <Section title={t("settings.general.appearance")}>
          <SettingsList>
            <ThemeRow />
            <WindowBackgroundRows />
            <PaletteRow />
            <PriceColorsRow />
            <CornerRadiusRow />
          </SettingsList>
        </Section>
        <Section title={t("settings.general.regional")}>
          <SettingsList>
            <LanguageRow />
            <TimeZoneRow />
          </SettingsList>
        </Section>
        <TraySettings />
        <Section aria-label={t("onboarding.restart.label")}>
          <SettingsList>
            <SetupGuideRow />
          </SettingsList>
        </Section>
      </>
    ),
    [SettingsSection.MarketData]: <MarketDataSettings />,
    [SettingsSection.Brokers]: <BrokerSettings />,
    [SettingsSection.Orders]: <TradingSettings />,
    [SettingsSection.Models]: <AgentSettings />,
    [SettingsSection.Skills]: <AgentSkills />,
    [SettingsSection.Mcp]: <McpSettings server={server} />,
    [SettingsSection.Memory]: <MemorySettings />,
    [SettingsSection.Schedules]: (
      <Section
        title={t("settings.schedules.collections.title")}
        description={t("settings.schedules.collections.description")}>
        <CollectionList />
      </Section>
    ),
    [SettingsSection.WebSearch]: <WebSearchSettings />,
    [SettingsSection.Decisions]: <DecisionsSettings />,
    [SettingsSection.Embeddings]: <EmbeddingsSettings />,
    [SettingsSection.CodeExecution]: <CodeExecutionSettings />,
    [SettingsSection.Devices]: <DevicesSettings />,
    [SettingsSection.Storage]: <StorageSettings />,
    [SettingsSection.Backup]: <BackupSettings />,
    [SettingsSection.Observability]: <TelemetrySettings />,
    [SettingsSection.About]: <AboutSettings />,
  };

  return (
    <SoughtPlaceContext value={section}>
      <Page title={t(`settings.sections.${section}`)}>{content[section]}</Page>
    </SoughtPlaceContext>
  );
}
