import type { StartAdapter } from "@solyx/agent/external-process";
import type { AppChannel } from "@solyx/api/app-channel";
import type { ColorScheme, PaletteColors } from "@solyx/api/palette";
import type { Theme, WindowBackground } from "@solyx/api/settings";
import type { FubonSessionOptions } from "@solyx/brokers/fubon";

import type { KernelProcess } from "./modules/kernel/kernel-client.ts";
import type { FubonProcess } from "./modules/market/fubon-client.ts";
import type { SecretCipher } from "./modules/settings/secret-store.ts";
import type { SettingsShell } from "./modules/settings/settings.route.ts";
import type { ReportError } from "./modules/telemetry/diagnostics.ts";
import type { TrayShell } from "./modules/tray/tray.ts";
import type { Updater } from "./modules/updates/updates.ts";

/** What the app's windows show: the theme, and the palette of each scheme the theme may pick. */
export interface WindowPaint {
  theme: Theme;
  background: WindowBackground;
  colors: Record<ColorScheme, PaletteColors>;
}

/**
 * What the services ask of the process that runs them, the only code that touches Electron. Every
 * fact here is fixed for the app's run.
 */
export interface Host {
  /** The app's name, which names its data, its config folder and its secret store entry. */
  name: string;
  version: string;
  channel: AppChannel;
  /** The computer's language, which the user's own pick overrides. */
  locale: string;
  /** Where the app keeps its secrets, caches and databases. */
  dataDir: string;
  /** The folder holding the renderer's build, which the edge serves to paired devices. */
  webRoot: string;
  homeDir: string;
  /** This computer's windows can blur the desktop behind them. */
  hasGlass: boolean;
  cipher: SecretCipher;
  /** The channel's update feed; `null` where the build has none. */
  updater: Updater | null;
  reportError: ReportError;
  /**
   * `fetch` over Chromium's network stack instead of Node's, for a server whose certificate
   * verifies only once the intermediate it leaves out of its chain is fetched, as a browser does.
   * It writes no cookie or cached answer to disk and shares none with a window.
   */
  chromiumFetch: typeof fetch;
  openFubonProcess(options: FubonSessionOptions): Promise<FubonProcess>;
  /** Starts the kernel in a utility process of its own, which holds nothing of the backend's. */
  openKernelProcess(): Promise<KernelProcess>;
  /** Starts the app's copy of an external agent's adapter in a utility process of its own. */
  openAdapterProcess: StartAdapter;
  /** Opens `url` in the user's browser. */
  openExternal(url: string): void;
  /** Brings the app's window to the front, opening one when none is. */
  showWindow(): void;
  /** Gives the windows open now, and those opened later, what they show. */
  paintWindows(paint: WindowPaint): void;
  tray: TrayShell;
  settings: SettingsShell;
  /** Quits the app and starts it again; quitting closes what is open first, as any quit does. */
  restart(): void;
  /** Moves a file or folder to the computer's trash, where the user can take it back. */
  trashItem(path: string): Promise<void>;
}
