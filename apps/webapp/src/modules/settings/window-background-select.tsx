import { useId } from "react";

import { Description } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { WindowBackground } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";
import { EnumToggle } from "../../components/enum-toggle.tsx";

import { SaveError } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";
import { WindowPicture } from "./window-picture.tsx";

/** What the window lies on; glass is offered only where the computer's windows have it. */
export function WindowBackgroundSelect() {
  const { t } = useTranslation();
  const labelId = useId();
  const descriptionId = useId();
  const { data } = useQuery(appearanceQuery());

  const save = useMutation(orpc.settings.setBackground.mutationOptions());

  if (!data) return null;

  const options = Object.values(WindowBackground).filter(
    (background) => background !== WindowBackground.Glass || data.hasGlass
  );

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-sm font-medium">
        {t("settings.background")}
      </span>
      <EnumToggle
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        isDisabled={save.isPending}
        options={options}
        value={data.background}
        labelOf={(background) => t(`settings.backgrounds.${background}`)}
        onChange={(next) => save.mutate(next)}
      />
      <Description id={descriptionId}>
        {t(`settings.background-descriptions.${data.background}`)}
      </Description>
      {data.background === WindowBackground.Picture ? <WindowPicture /> : null}
      <SaveError error={save.error} />
    </div>
  );
}
