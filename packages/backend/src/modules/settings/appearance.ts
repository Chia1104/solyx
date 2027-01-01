import { isEqual } from "es-toolkit";

import {
  ColorScheme,
  Palette,
  hasPalette,
  isCustomPalette,
  resolvePalette,
} from "@solyx/api/palette";
import type {
  CustomPalette,
  PaletteColors,
  PaletteToken,
} from "@solyx/api/palette";
import { WindowBackground } from "@solyx/api/settings";
import type {
  Appearance,
  LanguagePreference,
  PictureLook,
  PriceColors,
  Theme,
  TimeZonePreference,
} from "@solyx/api/settings";
import { isEnumValue } from "@solyx/utils/is";

import type { ConfigEntry, ConfigFile } from "./config-file.ts";
import type { WindowPicture } from "./window-picture.ts";

interface AppearanceOptions {
  config: ConfigFile;
  hasGlass: boolean;
  picture: WindowPicture;
  /** The appearance changed, saved here or by hand in the config file; called once per change. */
  onChange: (appearance: Appearance) => void;
}

/** The theme, the windows' background, the palettes each scheme shows, the price colours, the language and the clock, with the rules for the user's own palettes. */
export function createAppearance({
  config,
  hasGlass,
  picture,
  onChange,
}: AppearanceOptions) {
  const read = (): Appearance => ({
    ...config.read().appearance,
    hasGlass,
    picture: picture.version(),
  });

  let shown = read();

  /** Tells what changed, the picture among it, which the config file does not hold. */
  function announce() {
    const next = read();

    if (isEqual(next, shown)) return;

    shown = next;
    onChange(next);
  }

  config.onChange(announce);

  /** The custom palette `id`, or an error for one that is built in or gone. */
  function customPalette(id: string): CustomPalette {
    const { palettes } = read();

    if (!isCustomPalette(id, palettes)) {
      throw new Error(`No custom palette "${id}"`);
    }

    return palettes[id];
  }

  return {
    read,

    colors(scheme: ColorScheme): PaletteColors {
      const { palette, palettes } = read();

      return resolvePalette(palette[scheme], palettes, scheme);
    },

    setTheme(theme: Theme) {
      config.set(["appearance", "theme"], theme);
    },

    setBackground(background: WindowBackground) {
      config.set(["appearance", "background"], background);
    },

    picture: () => picture.read(),

    async setPicture(saved: Blob) {
      await picture.save(saved);
      config.set(["appearance", "background"], WindowBackground.Picture);
      announce();
    },

    async deletePicture() {
      await picture.remove();

      if (read().background === WindowBackground.Picture) {
        config.set(["appearance", "background"], WindowBackground.Classic);
      }

      announce();
    },

    setPictureLook(look: PictureLook) {
      config.set(["appearance", "pictureLook"], look);
    },

    /** Clearing a palette override restores inheritance. Clearing the global value restores the default. */
    setCornerRadius(radius: number | null, palette?: string) {
      if (palette === undefined) {
        config.set(["appearance", "cornerRadius"], radius ?? undefined);

        return;
      }

      customPalette(palette);
      config.set(
        ["appearance", "palettes", palette, "cornerRadius"],
        radius ?? undefined
      );
    },

    setPalette(scheme: ColorScheme, palette: string) {
      if (!hasPalette(palette, read().palettes)) {
        throw new Error(`No palette "${palette}"`);
      }

      config.set(["appearance", "palette", scheme], palette);
    },

    /**
     * Saves a copy of `source` under the first free `custom-n` id and returns it. A copy of a
     * built-in palette sets nothing over it; a copy of a custom one keeps its colours.
     */
    copyPalette(source: string, name: string): string {
      const { palettes } = read();

      const copy: CustomPalette | undefined = isCustomPalette(source, palettes)
        ? { ...palettes[source], name }
        : isEnumValue(Palette, source)
          ? { name, extends: source, light: {}, dark: {} }
          : undefined;

      if (!copy) throw new Error(`No palette "${source}"`);

      let number = 1;

      while (Object.hasOwn(palettes, `custom-${number}`)) number += 1;

      const id = `custom-${number}`;

      config.set(["appearance", "palettes", id], copy);

      return id;
    },

    renamePalette(palette: string, name: string) {
      customPalette(palette);
      config.set(["appearance", "palettes", palette, "name"], name);
    },

    /** `null` goes back to the base palette's colour. */
    setPaletteColor(
      palette: string,
      scheme: ColorScheme,
      token: PaletteToken,
      color: string | null
    ) {
      customPalette(palette);
      config.set(
        ["appearance", "palettes", palette, scheme, token],
        color ?? undefined
      );
    },

    /** A scheme that showed it goes back to the palette it was copied from. */
    deletePalette(palette: string) {
      const { extends: base } = customPalette(palette);
      const showing = read().palette;

      config.update([
        [["appearance", "palettes", palette], undefined],
        ...Object.values(ColorScheme)
          .filter((scheme) => showing[scheme] === palette)
          .map((scheme): ConfigEntry => [
            ["appearance", "palette", scheme],
            base,
          ]),
      ]);
    },

    setPriceColors(priceColors: PriceColors) {
      config.set(["appearance", "priceColors"], priceColors);
    },

    setLanguage(language: LanguagePreference) {
      config.set(["appearance", "language"], language);
    },

    setTimeZone(timeZone: TimeZonePreference) {
      config.set(["appearance", "timeZone"], timeZone);
    },
  };
}

export type AppearanceSettings = ReturnType<typeof createAppearance>;
