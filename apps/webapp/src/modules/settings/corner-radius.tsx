import { Button } from "@heroui/react";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { DEFAULT_CORNER_RADIUS, MAX_CORNER_RADIUS } from "@solyx/api/palette";
import type { Appearance } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";

import { SliderRow } from "./setting-slider.tsx";
import { SaveError } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

export function CornerRadiusRow({ palette }: { palette?: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data } = useSuspenseQuery(appearanceQuery());
  const custom = palette === undefined ? undefined : data.palettes[palette];
  const radius = custom?.cornerRadius ?? data.cornerRadius;

  const inherited = custom
    ? custom.cornerRadius === undefined
    : radius === DEFAULT_CORNER_RADIUS;

  const save = useMutation(
    orpc.settings.setCornerRadius.mutationOptions({
      onError: () =>
        queryClient.invalidateQueries({
          queryKey: orpc.settings.appearance.key(),
        }),
    })
  );

  const preview = (next: number) => {
    queryClient.setQueryData<Appearance>(
      orpc.settings.appearance.queryKey(),
      (current) => {
        if (!current) return current;

        if (palette === undefined) return { ...current, cornerRadius: next };

        return {
          ...current,
          palettes: {
            ...current.palettes,
            [palette]: { ...current.palettes[palette], cornerRadius: next },
          },
        };
      }
    );
  };

  return (
    <SliderRow
      label={t(custom ? "settings.palette-radius" : "settings.corner-radius")}
      description={t(
        custom
          ? "settings.palette-radius-description"
          : "settings.corner-radius-description"
      )}
      output={t("settings.radius-value", { radius })}
      min={0}
      max={MAX_CORNER_RADIUS}
      value={radius}
      onPreview={preview}
      onSave={(next) => save.mutate({ palette, radius: next })}
      action={
        // Always there, since one that came and went would move the slider under the pointer.
        <Button
          size="sm"
          variant="tertiary"
          isDisabled={inherited || save.isPending}
          onPress={() => save.mutate({ palette, radius: null })}>
          {t(custom ? "settings.radius-inherit" : "settings.radius-reset")}
        </Button>
      }>
      <SaveError error={save.error} />
    </SliderRow>
  );
}
