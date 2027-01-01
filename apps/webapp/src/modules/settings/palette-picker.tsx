import { useId, useState } from "react";
import type { CSSProperties } from "react";

import { Button, cn } from "@heroui/react";
import {
  Copy01Icon,
  Moon02Icon,
  PencilEdit02Icon,
  Sun03Icon,
} from "@hugeicons/core-free-icons";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ToggleButton } from "react-aria-components";
import { useTranslation } from "react-i18next";

import {
  ColorScheme,
  Palette,
  isCustomPalette,
  resolvePalette,
} from "@solyx/api/palette";
import type { Appearance } from "@solyx/api/settings";

import { client, orpc } from "../../app/rpc.ts";
import { Icon } from "../../components/icon.tsx";

import { PaletteEditor } from "./palette-editor.tsx";
import { usePaletteName } from "./palette-name.ts";
import { SaveError, SettingsRow } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

const SCHEME_ICON = {
  [ColorScheme.Light]: Sun03Icon,
  [ColorScheme.Dark]: Moon02Icon,
};

function swatchStyle(
  appearance: Appearance,
  palette: string,
  scheme: ColorScheme
): CSSProperties {
  const colors = resolvePalette(palette, appearance.palettes, scheme);

  return {
    background: [
      `radial-gradient(circle at 70% 28%, ${colors.accent}, transparent 68%)`,
      `radial-gradient(circle at 28% 78%, ${colors.surfaceTertiary}, transparent 72%)`,
      colors.background,
    ].join(", "),
  };
}

/** One palette: a swatch for each scheme that shows it, and copying or editing it. */
function PaletteCard({
  palette,
  data,
  editable,
  isEditing,
  isDisabled,
  onPick,
  onEdit,
  onCopy,
}: {
  palette: string;
  data: Appearance;
  editable: boolean;
  isEditing: boolean;
  isDisabled: boolean;
  onPick: (scheme: ColorScheme) => void;
  onEdit: () => void;
  onCopy: () => void;
}) {
  const { t } = useTranslation();
  const name = usePaletteName()(palette);

  return (
    <div className={cn("flex flex-col gap-2 well p-4", editable && "pb-2")}>
      <div className="flex justify-center gap-4">
        {Object.values(ColorScheme).map((scheme) => {
          const icon = SCHEME_ICON[scheme];
          const selected = data.palette[scheme] === palette;

          return (
            <ToggleButton
              key={scheme}
              aria-label={t("settings.palette-swatch", {
                palette: name,
                scheme: t(`settings.themes.${scheme}`),
              })}
              isSelected={selected}
              isDisabled={isDisabled}
              onChange={(next) => {
                if (next) onPick(scheme);
              }}
              style={swatchStyle(data, palette, scheme)}
              className="relative size-11 rounded-full ring-1 ring-border outline-none data-focus-visible:ring-2 data-focus-visible:ring-focus data-focus-visible:ring-offset-2 data-focus-visible:ring-offset-surface data-selected:ring-2 data-selected:ring-accent data-selected:ring-offset-2 data-selected:ring-offset-surface">
              {selected ? (
                <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border border-border bg-surface text-foreground">
                  <Icon icon={icon} className="size-3" />
                </span>
              ) : null}
            </ToggleButton>
          );
        })}
      </div>
      <div className="flex items-center gap-1">
        <span
          className={cn(
            "min-w-0 grow truncate text-sm",
            !editable && "text-center"
          )}>
          {name}
        </span>
        {editable && isCustomPalette(palette, data.palettes) ? (
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={t("settings.palette-edit", { name })}
            aria-pressed={isEditing}
            className="text-muted"
            onPress={onEdit}>
            <Icon icon={PencilEdit02Icon} />
          </Button>
        ) : null}
        {editable ? (
          <Button
            isIconOnly
            size="sm"
            variant="ghost"
            aria-label={t("settings.palette-copy", { name })}
            className="text-muted"
            isDisabled={isDisabled}
            onPress={onCopy}>
            <Icon icon={Copy01Icon} />
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The palette picked for each scheme, unfolding into a card per palette, built-in ones first, with
 * a swatch per scheme; picking a swatch sets that scheme's palette. While `editable`, any palette
 * can be copied into one of the user's own, which they can edit; first-run setup only picks.
 */
export function PaletteRow({ editable = true }: { editable?: boolean }) {
  const { t } = useTranslation();
  const gridId = useId();
  const [unfolded, setUnfolded] = useState(false);
  const paletteName = usePaletteName();
  const { data } = useQuery(appearanceQuery());
  const [editing, setEditing] = useState<string | null>(null);

  const save = useMutation(orpc.settings.setPalette.mutationOptions());

  const copy = useMutation({
    mutationFn: (palette: string) =>
      client.settings.copyPalette({
        palette,
        name: t("settings.palette-copy-name", { name: paletteName(palette) }),
      }),
    onSuccess: setEditing,
  });

  if (!data) return null;

  const label = t("settings.palette");
  const palettes = [...Object.values(Palette), ...Object.keys(data.palettes)];

  return (
    <SettingsRow
      label={label}
      description={t("settings.palette-description")}
      actions={
        <>
          {Object.values(ColorScheme).map((scheme) => (
            <span
              key={scheme}
              title={t(`settings.themes.${scheme}`)}
              className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
              <span
                aria-hidden
                style={swatchStyle(data, data.palette[scheme], scheme)}
                className="size-4 shrink-0 rounded-full ring-1 ring-border"
              />
              <span className="sr-only">{t(`settings.themes.${scheme}`)}</span>
              <span className="truncate">
                {paletteName(data.palette[scheme])}
              </span>
            </span>
          ))}
          <Button
            size="sm"
            variant="secondary"
            aria-expanded={unfolded}
            aria-controls={unfolded ? gridId : undefined}
            onPress={() => setUnfolded(!unfolded)}>
            {t(unfolded ? "settings.palette-fold" : "settings.palette-unfold", {
              count: palettes.length,
            })}
          </Button>
        </>
      }>
      {unfolded ? (
        <div
          role="group"
          id={gridId}
          aria-label={label}
          className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3">
          {palettes.map((palette) => (
            <PaletteCard
              key={palette}
              palette={palette}
              data={data}
              editable={editable}
              isEditing={editing === palette}
              isDisabled={save.isPending || copy.isPending}
              onPick={(scheme) => save.mutate({ scheme, palette })}
              onEdit={() => setEditing(editing === palette ? null : palette)}
              onCopy={() => copy.mutate(palette)}
            />
          ))}
        </div>
      ) : null}
      <SaveError error={save.error ?? copy.error} />
      {editing && isCustomPalette(editing, data.palettes) ? (
        <PaletteEditor
          key={editing}
          id={editing}
          palette={data.palettes[editing]}
          globalRadius={data.cornerRadius}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </SettingsRow>
  );
}
