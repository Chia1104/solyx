import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { LanguagePreference } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";

import { SaveError, SelectRow } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

export function LanguageRow() {
  const { t } = useTranslation();
  const { data } = useSuspenseQuery(appearanceQuery());

  const save = useMutation(orpc.settings.setLanguage.mutationOptions());

  return (
    <SelectRow
      label={t("settings.language")}
      description={t("settings.language-description")}
      className="w-56"
      value={data.language}
      isDisabled={save.isPending}
      options={Object.values(LanguagePreference).map((option) => ({
        id: option,
        label: t(`locale.${option}`),
      }))}
      onChange={(next) => save.mutate(next)}>
      <SaveError error={save.error} />
    </SelectRow>
  );
}
