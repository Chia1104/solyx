import { Button, Description, Label, Slider } from "@heroui/react";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { DEFAULT_CORNER_RADIUS, MAX_CORNER_RADIUS } from "@solyx/api/palette";
import type { Appearance } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";

import { SaveError } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

export function CornerRadius({ palette }: { palette?: string }) {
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

  const preview = (next: number | number[]) => {
    if (Array.isArray(next)) return;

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
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-4">
        <Slider
          className="max-w-xs min-w-0 gap-2"
          minValue={0}
          maxValue={MAX_CORNER_RADIUS}
          step={1}
          value={radius}
          onChange={preview}
          onChangeEnd={(next) => {
            if (!Array.isArray(next)) save.mutate({ palette, radius: next });
          }}>
          <Label>
            {t(custom ? "settings.palette-radius" : "settings.corner-radius")}
          </Label>
          <Slider.Output>
            {t("settings.radius-value", { radius })}
          </Slider.Output>
          <Slider.Track className="h-3 border-x-2">
            <Slider.Fill />
            <Slider.Thumb className="size-4 rounded-full after:size-3 after:rounded-full" />
          </Slider.Track>
        </Slider>
        <Button
          size="sm"
          variant="ghost"
          isDisabled={inherited || save.isPending}
          onPress={() => save.mutate({ palette, radius: null })}>
          {t(custom ? "settings.radius-inherit" : "settings.radius-reset")}
        </Button>
      </div>
      <Description>
        {t(
          custom
            ? "settings.palette-radius-description"
            : "settings.corner-radius-description"
        )}
      </Description>
      <SaveError error={save.error} />
    </div>
  );
}
