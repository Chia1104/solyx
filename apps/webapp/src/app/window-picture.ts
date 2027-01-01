import { WindowBackground } from "@solyx/api/settings";
import type { Appearance } from "@solyx/api/settings";

import { inWindow } from "./device.ts";
import { client } from "./rpc.ts";

/** The version of the picture the window lies on or is loading; `null` for none. */
let wanted: string | null = null;

let url: string | undefined;

/**
 * Lays the window on the user's picture while it is their background, for styles.css to draw. The
 * window keeps what it lay on until a picture has loaded.
 */
export async function followPicture({
  background,
  picture,
  pictureLook,
}: Pick<Appearance, "background" | "picture" | "pictureLook">) {
  const root = document.documentElement;

  root.style.setProperty("--picture-cover", `${pictureLook.cover}%`);
  root.style.setProperty("--page-cover", `${pictureLook.pageCover}%`);
  root.style.setProperty("--page-blur", `${pictureLook.pageBlur}px`);

  const version =
    inWindow && background === WindowBackground.Picture ? picture : null;

  if (version === wanted) return;

  wanted = version;

  const loaded = version === null ? null : await client.settings.picture();

  // Another was picked, or none, while this one loaded.
  if (wanted !== version) return;

  const last = url;

  url = loaded ? URL.createObjectURL(loaded) : undefined;
  root.toggleAttribute("data-picture", url !== undefined);

  if (url) root.style.setProperty("--window-picture", `url("${url}")`);
  else root.style.removeProperty("--window-picture");

  if (last) URL.revokeObjectURL(last);
}
