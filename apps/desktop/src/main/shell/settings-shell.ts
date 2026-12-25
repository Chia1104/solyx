import { BrowserWindow, app, dialog, webContents } from "electron";
import type { OpenDialogOptions } from "electron";

import { FubonFile } from "@solyx/api/settings";

// People know these by name rather than by Node's platform ids.
const OS_NAME: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "macOS",
  win32: "Windows",
  linux: "Linux",
};

const FUBON_FILE_DIALOG: Record<FubonFile, OpenDialogOptions> = {
  [FubonFile.Sdk]: { properties: ["openDirectory"] },
  [FubonFile.Certificate]: {
    properties: ["openFile"],
    filters: [{ name: "PKCS #12", extensions: ["pfx", "p12"] }],
  },
};

/** Asks for `file` over the window whose page `asking` names; `null` when none was picked. */
export async function chooseFubonFile(file: FubonFile, asking: number) {
  const page = webContents.fromId(asking);
  const window = page && BrowserWindow.fromWebContents(page);
  const options = FUBON_FILE_DIALOG[file];

  const { canceled, filePaths } = await (window
    ? dialog.showOpenDialog(window, options)
    : dialog.showOpenDialog(options));

  const [path] = filePaths;

  return canceled || path === undefined ? null : path;
}

export const about = () => ({
  name: app.getName(),
  version: app.getVersion(),
  packaged: app.isPackaged,
  electron: process.versions.electron,
  chromium: process.versions.chrome,
  node: process.versions.node,
  os: `${OS_NAME[process.platform] ?? process.platform} ${process.getSystemVersion()} (${process.arch})`,
});
