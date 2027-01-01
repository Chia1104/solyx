import { useId } from "react";

import { Description } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { Theme } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";
import { EnumToggle } from "../../components/enum-toggle.tsx";

import { CornerRadius } from "./corner-radius.tsx";
import { SaveError } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";
import { WindowBackgroundSelect } from "./window-background-select.tsx";

export function ThemeSelect() {
  const { t } = useTranslation();
  const labelId = useId();
  const descriptionId = useId();
  const { data } = useQuery(appearanceQuery());

  const save = useMutation(orpc.settings.setTheme.mutationOptions());

  return (
    <>
      <div className="flex flex-col gap-2">
        <span id={labelId} className="text-sm font-medium">
          {t("settings.theme")}
        </span>
        <EnumToggle
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          isDisabled={!data || save.isPending}
          options={Object.values(Theme)}
          value={data?.theme}
          labelOf={(theme) => t(`settings.themes.${theme}`)}
          onChange={(next) => save.mutate(next)}
        />
        <Description id={descriptionId}>
          {t("settings.theme-description")}
        </Description>
        <SaveError error={save.error} />
      </div>
      <WindowBackgroundSelect />
      <CornerRadius />
    </>
  );
}
