import {
  Activity01Icon,
  BankIcon,
  BotIcon,
  Brain01Icon,
  ChartCandlestickIcon,
  CloudUploadIcon,
  Clock01Icon,
  CommandLineIcon,
  Database01Icon,
  GitMergeIcon,
  InformationCircleIcon,
  Invoice01Icon,
  JusticeScale01Icon,
  LaptopPhoneSyncIcon,
  MagicWand01Icon,
  McpServerIcon,
  Search01Icon,
  SlidersHorizontalIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

import { SettingsSection } from "@solyx/api/settings-section";

export const SECTION_ICON: Record<SettingsSection, IconSvgElement> = {
  [SettingsSection.General]: SlidersHorizontalIcon,
  [SettingsSection.MarketData]: ChartCandlestickIcon,
  [SettingsSection.Brokers]: BankIcon,
  [SettingsSection.Orders]: Invoice01Icon,
  [SettingsSection.Models]: BotIcon,
  [SettingsSection.Skills]: MagicWand01Icon,
  [SettingsSection.Mcp]: McpServerIcon,
  [SettingsSection.Memory]: Brain01Icon,
  [SettingsSection.Schedules]: Clock01Icon,
  [SettingsSection.WebSearch]: Search01Icon,
  [SettingsSection.Decisions]: JusticeScale01Icon,
  [SettingsSection.Embeddings]: GitMergeIcon,
  [SettingsSection.CodeExecution]: CommandLineIcon,
  [SettingsSection.Devices]: LaptopPhoneSyncIcon,
  [SettingsSection.Storage]: Database01Icon,
  [SettingsSection.Backup]: CloudUploadIcon,
  [SettingsSection.Observability]: Activity01Icon,
  [SettingsSection.About]: InformationCircleIcon,
};
