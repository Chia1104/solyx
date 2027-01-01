import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { openExternal } from "@solyx/db/external";
import { openMemory } from "@solyx/db/memory";
import { openNews } from "@solyx/db/news";
import { openResearch } from "@solyx/db/research";
import { openUserData } from "@solyx/db/user";

export const MIGRATIONS = fileURLToPath(
  new URL("../../db/migrations", import.meta.url)
);

/**
 * The app's folders on a computer kept under `root`, with every database made as the app starts.
 * The user's stays open while a backup is made, as the app has it; `user` opens it again.
 */
export async function computerIn(root: string) {
  const folders = {
    dataDir: join(root, "data"),
    configDir: join(root, "config"),
    workspaces: join(root, "data", "agent-workspaces"),
  };

  await mkdir(folders.dataDir, { recursive: true });

  const user = () =>
    openUserData(
      join(folders.dataDir, "user.sqlite"),
      join(MIGRATIONS, "user")
    );

  const opened = user();

  openExternal(
    join(folders.dataDir, "external.sqlite"),
    join(MIGRATIONS, "external")
  ).close();
  openMemory(
    join(folders.dataDir, "memory.sqlite"),
    join(MIGRATIONS, "memory")
  ).close();
  openNews(
    join(folders.dataDir, "news.sqlite"),
    join(MIGRATIONS, "news")
  ).close();
  openResearch(
    join(folders.dataDir, "research.sqlite"),
    join(MIGRATIONS, "research")
  ).close();
  await (
    await openNodeSqliteStorage(join(folders.dataDir, "conversations.sqlite"))
  ).close(BACKGROUND_CONTEXT);

  return { folders, opened, user };
}
