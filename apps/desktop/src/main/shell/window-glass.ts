import type { BrowserWindow } from "electron";

// Windows 11 22H2, the first that blurs the desktop under a window.
const ACRYLIC_BUILD = 22621;

/** Whether `platform`, at its `version` as Electron reads it, can blur the desktop under a window. */
export function hasGlass(platform: NodeJS.Platform, version: string): boolean {
  if (platform === "darwin") return true;

  return platform === "win32" && Number(version.split(".")[2]) >= ACRYLIC_BUILD;
}

/**
 * The macOS material glass shows. Every window is created with it, since one created without
 * composites as opaque for good, and glass it took on later would keep what moved over it.
 */
export const GLASS_VIBRANCY = "sidebar";

const acrylicWindows = new WeakSet<BrowserWindow>();

/** Has the system blur the desktop under the window, or stop; the window's own background must be clear to show it. */
export function setGlass(win: BrowserWindow, glass: boolean) {
  if (process.platform === "darwin") {
    win.setVibrancy(glass ? GLASS_VIBRANCY : null);

    return;
  }

  // Even taking away a material the window never had has Windows draw its frame again.
  if (acrylicWindows.has(win) === glass) return;

  if (glass) acrylicWindows.add(win);
  else acrylicWindows.delete(win);

  win.setBackgroundMaterial(glass ? "acrylic" : "none");
}
