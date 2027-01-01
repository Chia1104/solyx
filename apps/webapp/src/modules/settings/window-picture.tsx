import { Button } from "@heroui/react";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { FileTrigger } from "react-aria-components";
import { useTranslation } from "react-i18next";

import { PICTURE_RANGES, PictureSetting } from "@solyx/api/settings";
import type { Appearance } from "@solyx/api/settings";

import { client, orpc } from "../../app/rpc.ts";

import { PICTURE_SOURCES, toPicture } from "./picture-file.ts";
import { SettingSlider } from "./setting-slider.tsx";
import { SaveError } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

/** Picks the picture the window lies on, and how it shows. */
export function WindowPicture() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(appearanceQuery());

  const pick = useMutation({
    mutationFn: async (source: File) => {
      const picture = await toPicture(source).catch((cause) => {
        throw new Error(t("settings.picture-unreadable"), { cause });
      });

      await client.settings.setPicture(picture);
    },
  });

  const remove = useMutation(orpc.settings.deletePicture.mutationOptions());

  const look = useMutation(
    orpc.settings.setPictureLook.mutationOptions({
      onError: () =>
        queryClient.invalidateQueries({
          queryKey: orpc.settings.appearance.key(),
        }),
    })
  );

  const preview = (setting: PictureSetting, value: number) => {
    queryClient.setQueryData<Appearance>(
      orpc.settings.appearance.queryKey(),
      (current) =>
        current && {
          ...current,
          pictureLook: { ...current.pictureLook, [setting]: value },
        }
    );
  };

  const busy = pick.isPending || remove.isPending;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <FileTrigger
          acceptedFileTypes={PICTURE_SOURCES}
          onSelect={(list) => {
            const file = list?.[0];

            if (file) pick.mutate(file);
          }}>
          <Button size="sm" variant="secondary" isPending={busy}>
            {t(
              data.picture
                ? "settings.picture-replace"
                : "settings.picture-pick"
            )}
          </Button>
        </FileTrigger>
        {data.picture ? (
          <Button
            size="sm"
            variant="ghost"
            isDisabled={busy}
            onPress={() => remove.mutate()}>
            {t("settings.picture-remove")}
          </Button>
        ) : null}
      </div>
      {data.picture
        ? Object.values(PictureSetting).map((setting) => (
            <SettingSlider
              key={setting}
              label={t(`settings.picture-look.${setting}`)}
              output={t(`settings.picture-look.${setting}-value`, {
                value: data.pictureLook[setting],
              })}
              min={PICTURE_RANGES[setting].min}
              max={PICTURE_RANGES[setting].max}
              value={data.pictureLook[setting]}
              onPreview={(next) => preview(setting, next)}
              onSave={(next) =>
                look.mutate({ ...data.pictureLook, [setting]: next })
              }
            />
          ))
        : null}
      <SaveError error={pick.error ?? remove.error ?? look.error} />
    </div>
  );
}
