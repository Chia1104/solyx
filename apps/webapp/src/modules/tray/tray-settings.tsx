import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { orpc } from "../../app/rpc.ts";
import { Section } from "../../components/section.tsx";
import {
  RowSwitch,
  SaveError,
  SettingsList,
  SettingsRow,
} from "../settings/settings-list.tsx";
import { traySettingsQuery } from "../settings/settings-query.ts";

/** Whether the app stays open in the tray once its last window closes, and leaves the Dock then. */
export function TraySettings() {
  const { t } = useTranslation();
  const { data } = useQuery(traySettingsQuery());

  const show = useMutation(orpc.settings.setTrayShown.mutationOptions());

  const hideDock = useMutation(orpc.settings.setDockHidden.mutationOptions());

  if (!data) return null;

  // Only macOS has a Dock, and its tray is the menu bar.
  const showLabel = data.hasDock
    ? t("settings.tray.show-menu-bar")
    : t("settings.tray.show-system-tray");

  return (
    <Section title={t("settings.tray.title")}>
      <SettingsList>
        <SettingsRow
          label={showLabel}
          description={t("settings.tray.show-description")}
          actions={
            <RowSwitch
              label={showLabel}
              isSelected={data.show}
              isDisabled={show.isPending}
              onChange={(shown) => show.mutate(shown)}
            />
          }>
          <SaveError error={show.error} />
        </SettingsRow>
        {data.hasDock ? (
          <SettingsRow
            label={t("settings.tray.hide-dock")}
            description={t("settings.tray.hide-dock-description")}
            actions={
              <RowSwitch
                label={t("settings.tray.hide-dock")}
                isSelected={data.show && data.hideDock}
                isDisabled={!data.show || hideDock.isPending}
                onChange={(hidden) => hideDock.mutate(hidden)}
              />
            }>
            <SaveError error={hideDock.error} />
          </SettingsRow>
        ) : null}
      </SettingsList>
    </Section>
  );
}
