import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  ColorScheme,
  PALETTES,
  Palette,
  PaletteToken,
} from "@solyx/api/palette";
import {
  PICTURE_TYPE,
  PriceColors,
  Theme,
  WindowBackground,
  shownBackground,
} from "@solyx/api/settings";
import { FuglePlan } from "@solyx/market-data/fugle";

import { createAppearance } from "../src/modules/settings/appearance.ts";
import { createConfigFile } from "../src/modules/settings/config-file.ts";
import { createWindowPicture } from "../src/modules/settings/window-picture.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-appearance-"));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

function setup() {
  const config = createConfigFile(join(directory, ".solyx", "config.json"));
  const onChange = vi.fn();

  config.create();

  const picture = createWindowPicture(join(directory, "picture.webp"));

  const appearance = createAppearance({
    config,
    hasGlass: true,
    picture,
    onChange,
  });

  return { config, picture, appearance, onChange };
}

test("glass is kept but not shown on a computer whose windows have none", () => {
  const { config, picture, appearance } = setup();

  appearance.setBackground(WindowBackground.Glass);

  expect(shownBackground(appearance.read())).toBe(WindowBackground.Glass);

  const elsewhere = createAppearance({
    config,
    hasGlass: false,
    picture,
    onChange: vi.fn(),
  });

  expect(elsewhere.read().background).toBe(WindowBackground.Glass);
  expect(shownBackground(elsewhere.read())).toBe(WindowBackground.Classic);
});

test("a picture shows as it is saved, tells of one in its place, and leaves classic behind", async () => {
  const { appearance, onChange } = setup();

  const pick = (text: string) =>
    appearance.setPicture(new Blob([text], { type: PICTURE_TYPE }));

  appearance.setBackground(WindowBackground.Picture);
  expect(shownBackground(appearance.read())).toBe(WindowBackground.Classic);
  expect(await appearance.picture()).toBeNull();

  await pick("sea");

  const sea = appearance.read();

  expect(sea.background).toBe(WindowBackground.Picture);
  expect(onChange).toHaveBeenLastCalledWith(sea);

  await pick("mountain");

  // The config file says the same as before, so only the picture tells.
  expect(appearance.read().picture).not.toBe(sea.picture);
  expect(onChange).toHaveBeenLastCalledWith(appearance.read());
  expect(await (await appearance.picture())?.text()).toBe("mountain");

  await appearance.deletePicture();

  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({
      background: WindowBackground.Classic,
      picture: null,
    })
  );
});

test("a copy takes the next free id, and a copy of a custom palette keeps its colours", () => {
  const { appearance } = setup();

  const first = appearance.copyPalette(Palette.Iris, "Mine");

  appearance.setPaletteColor(
    first,
    ColorScheme.Light,
    PaletteToken.Accent,
    "#aa3366"
  );

  const second = appearance.copyPalette(first, "Mine again");

  expect([first, second]).toEqual(["custom-1", "custom-2"]);
  expect(appearance.read().palettes[second]).toEqual({
    name: "Mine again",
    extends: Palette.Iris,
    [ColorScheme.Light]: { accent: "#aa3366" },
    [ColorScheme.Dark]: {},
  });
  expect(() => appearance.copyPalette("gone", "Nope")).toThrow(
    'No palette "gone"'
  );
});

test("a shown custom palette paints its colours over its base, and clearing one goes back to the base's", () => {
  const { appearance } = setup();
  const id = appearance.copyPalette(Palette.Iris, "Mine");
  const base = PALETTES[Palette.Iris][ColorScheme.Dark];

  appearance.setPalette(ColorScheme.Dark, id);
  appearance.setPaletteColor(
    id,
    ColorScheme.Dark,
    PaletteToken.Accent,
    "#123456"
  );

  expect(appearance.colors(ColorScheme.Dark)).toEqual({
    ...base,
    accent: "#123456",
  });

  appearance.setPaletteColor(id, ColorScheme.Dark, PaletteToken.Accent, null);

  expect(appearance.colors(ColorScheme.Dark)).toEqual(base);
});

test("deleting a palette a scheme shows shows the palette it was copied from there", () => {
  const { appearance } = setup();
  const id = appearance.copyPalette(Palette.Iris, "Mine");

  appearance.setPalette(ColorScheme.Light, id);
  appearance.setPalette(ColorScheme.Dark, Palette.Blueprint);
  appearance.deletePalette(id);

  expect(appearance.read().palette).toEqual({
    [ColorScheme.Light]: Palette.Iris,
    [ColorScheme.Dark]: Palette.Blueprint,
  });
  expect(appearance.read().palettes).toEqual({});
});

test("built-in and missing palettes cannot be edited, and only known palettes can be shown", () => {
  const { appearance } = setup();

  expect(() => appearance.renamePalette(Palette.Iris, "Mine")).toThrow(
    'No custom palette "iris"'
  );
  expect(() =>
    appearance.setPaletteColor(
      "gone",
      ColorScheme.Light,
      PaletteToken.Accent,
      "#000000"
    )
  ).toThrow('No custom palette "gone"');
  expect(() => appearance.deletePalette("gone")).toThrow(
    'No custom palette "gone"'
  );
  expect(() => appearance.setPalette(ColorScheme.Light, "gone")).toThrow(
    'No palette "gone"'
  );
});

test("a custom radius survives copying and resets independently of the global setting", () => {
  const { appearance, onChange } = setup();
  const id = appearance.copyPalette(Palette.Blueprint, "Square");

  appearance.setCornerRadius(10);
  appearance.setCornerRadius(0, id);
  const copy = appearance.copyPalette(id, "Also square");

  expect(appearance.read().palettes[copy].cornerRadius).toBe(0);
  appearance.setCornerRadius(null, id);
  expect(appearance.read().palettes[id].cornerRadius).toBeUndefined();
  expect(appearance.read().cornerRadius).toBe(10);
  appearance.setCornerRadius(null);
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ cornerRadius: 6 })
  );
  expect(() => appearance.setCornerRadius(4, Palette.Iris)).toThrow(
    'No custom palette "iris"'
  );
});

test("each change is told once, and other settings are not", () => {
  const { config, appearance, onChange } = setup();

  appearance.setTheme(Theme.Dark);
  appearance.setTheme(Theme.Dark);
  config.set(["providers", "fugle", "plan"], FuglePlan.Developer);
  appearance.setPriceColors(PriceColors.GreenUp);

  expect(onChange.mock.calls.map(([told]) => told.theme)).toEqual([
    Theme.Dark,
    Theme.Dark,
  ]);
  expect(onChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ priceColors: PriceColors.GreenUp })
  );
});
