import { useCallback, useSyncExternalStore } from "react";

import { QueryObserver, useSuspenseQuery } from "@tanstack/react-query";

import { resolvePalette } from "@solyx/api/palette";
import type { ColorScheme, PaletteColors } from "@solyx/api/palette";
import type { Appearance } from "@solyx/api/settings";

import { appearanceQuery } from "../modules/settings/settings-query.ts";

import { applyPalettes, currentScheme, darkScheme } from "./palette.ts";
import { queryClient } from "./query-client.ts";
import { client, forEachEvent, orpc } from "./rpc.ts";
import { followPicture } from "./window-picture.ts";

/**
 * Mirrors the appearance Electron forwards, which is the theme chosen in settings or else the
 * computer's, and the palettes, price colours and background the backend pushes. Resolves once the saved
 * palettes apply, so the first render already shows them.
 */
export async function followAppearance() {
  void forEachEvent(client.settings.appearanceChanges(), (appearance) => {
    queryClient.setQueryData(orpc.settings.appearance.queryKey(), appearance);
  });

  // Whatever the query holds shows, so a palette being edited shows before it is saved.
  new QueryObserver(queryClient, appearanceQuery()).subscribe(({ data }) => {
    if (!data) return;

    applyPalettes(data);
    void followPicture(data);
  });

  applyPalettes(await queryClient.query(appearanceQuery()));
}

function subscribeToScheme(onChange: () => void) {
  darkScheme.addEventListener("change", onChange);

  return () => darkScheme.removeEventListener("change", onChange);
}

/** The scheme the window shows now. */
export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribeToScheme, currentScheme);
}

/** For canvas renderers, such as charts, that cannot read CSS custom properties. */
export function usePaletteColors(): PaletteColors {
  const scheme = useColorScheme();

  // A stable select runs again only when the appearance changes, so charts keep their options.
  const select = useCallback(
    (appearance: Appearance) =>
      resolvePalette(appearance.palette[scheme], appearance.palettes, scheme),
    [scheme]
  );

  return useSuspenseQuery({ ...appearanceQuery(), select }).data;
}
