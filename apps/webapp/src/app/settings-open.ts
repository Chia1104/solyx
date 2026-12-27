import { useMatchRoute } from "@tanstack/react-router";

import { Pane, useCanDock } from "./layout-store.ts";

export function useSettingsOpen() {
  const matchRoute = useMatchRoute();

  return matchRoute({ to: "/settings" }) !== false;
}

/**
 * The pane that shows whatever its toggle says: the symbols pane while it lists the settings
 * page's sections, which are reached nowhere else.
 */
export function useHeldPane(): Pane | undefined {
  const fits = useCanDock(Pane.Symbols);

  return useSettingsOpen() && fits ? Pane.Symbols : undefined;
}
