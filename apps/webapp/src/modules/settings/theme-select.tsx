import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { Theme } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";

import { SaveError, ToggleRow } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

export function ThemeRow() {
  const { t } = useTranslation();
  const { data } = useQuery(appearanceQuery());

  const save = useMutation(orpc.settings.setTheme.mutationOptions());

  return (
    <ToggleRow
      label={t("settings.theme")}
      description={t("settings.theme-description")}
      isDisabled={!data || save.isPending}
      options={Object.values(Theme)}
      value={data?.theme}
      labelOf={(theme) => t(`settings.themes.${theme}`)}
      onChange={(next) => save.mutate(next)}>
      <SaveError error={save.error} />
    </ToggleRow>
  );
}
