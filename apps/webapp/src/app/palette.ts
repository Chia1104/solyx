import { kebabCase } from "es-toolkit";

import { ColorScheme, resolvePalette } from "@solyx/api/palette";
import type { Appearance } from "@solyx/api/settings";

export const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");

export const currentScheme = (): ColorScheme =>
  darkScheme.matches ? ColorScheme.Dark : ColorScheme.Light;

// HeroUI switches palettes by these selectors; the light one also sits on :root, so it applies first.
const SCHEME_SELECTOR: Record<ColorScheme, string> = {
  [ColorScheme.Light]: ':root, .light, [data-theme="light"]',
  [ColorScheme.Dark]: '.dark, [data-theme="dark"]',
};

const paletteSheet = new CSSStyleSheet();

type Palettes = Pick<Appearance, "palette" | "palettes" | "cornerRadius">;

let applied: Palettes | undefined;

function applyScheme() {
  const scheme = currentScheme();
  const root = document.documentElement;

  root.classList.toggle(ColorScheme.Dark, scheme === ColorScheme.Dark);
  root.classList.toggle(ColorScheme.Light, scheme === ColorScheme.Light);
  root.dataset.theme = scheme;

  // styles.css keeps the page clear until this is set, so the window's own background shows.
  if (applied) root.dataset.palette = applied.palette[scheme];
}

/** Writes each scheme's palette as the custom properties HeroUI and styles.css read. */
export function applyPalettes(appearance: Palettes) {
  if (applied === appearance) return;

  if (!applied) {
    document.adoptedStyleSheets = [
      ...document.adoptedStyleSheets,
      paletteSheet,
    ];
    darkScheme.addEventListener("change", applyScheme);
  }

  applied = appearance;

  paletteSheet.replaceSync(
    Object.values(ColorScheme)
      .map((scheme) => {
        const colors = resolvePalette(
          appearance.palette[scheme],
          appearance.palettes,
          scheme
        );

        const radius =
          appearance.palettes[appearance.palette[scheme]]?.cornerRadius ??
          appearance.cornerRadius;

        const properties = Object.entries(colors)
          .map(([token, color]) => `--${kebabCase(token)}: ${color};`)
          .join(" ");

        return `${SCHEME_SELECTOR[scheme]} { --radius: ${radius}px; ${properties} }`;
      })
      .join("\n")
  );

  applyScheme();
}
