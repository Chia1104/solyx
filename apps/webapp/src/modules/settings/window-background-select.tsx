import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { WindowBackground } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";

import { SaveError, ToggleRow } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";
import { WindowPictureRows } from "./window-picture.tsx";

/** What the window lies on; glass is offered only where the computer's windows have it. */
export function WindowBackgroundRows() {
  const { t } = useTranslation();
  const { data } = useQuery(appearanceQuery());

  const save = useMutation(orpc.settings.setBackground.mutationOptions());

  if (!data) return null;

  return (
    <>
      <ToggleRow
        label={t("settings.background")}
        description={t(`settings.background-descriptions.${data.background}`)}
        isDisabled={save.isPending}
        options={Object.values(WindowBackground).filter(
          (background) => background !== WindowBackground.Glass || data.hasGlass
        )}
        value={data.background}
        labelOf={(background) => t(`settings.backgrounds.${background}`)}
        onChange={(next) => save.mutate(next)}>
        <SaveError error={save.error} />
      </ToggleRow>
      {data.background === WindowBackground.Picture ? (
        <WindowPictureRows />
      ) : null}
    </>
  );
}
