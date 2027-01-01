import { join } from "node:path";

/** Where the app keeps what a backup holds. */
export interface DataFolders {
  /** Electron's `userData`, which holds the databases. */
  dataDir: string;
  /** The folder of the config file and of what the user writes for the agent. */
  configDir: string;
  /** The folders the conversations' shell commands work in. */
  workspaces: string;
}

/** The conversations external agents run, which a backup made before the app had any lacks. */
export const EXTERNAL_DATABASE = "external";

/** The databases the app's own migrations keep, each `<name>.sqlite` in `userData`. */
export const DRIZZLE_DATABASES = [
  "user",
  "research",
  "memory",
  "news",
  EXTERNAL_DATABASE,
];

/** The agent's conversations, in the pi-durable schema Motoko keeps. */
export const AGENT_DATABASE = "conversations";

/**
 * The agent's conversations from before the app ran on Motoko, which a backup made then holds in
 * place of `AGENT_DATABASE`, and which the agent module converts as the app opens.
 */
export const OLD_AGENT_DATABASE = "agent";

/** The note of how far converting the old conversations got, which no backup holds. */
export const CONVERSION_PROGRESS = "agent-conversion.json";

/** The picture the windows lie on, a file in `userData`. */
export const WINDOW_PICTURE = "window-picture.webp";

/** One file or folder of a backup: its path inside the bundle and where the app keeps it. */
export interface BackupPlace {
  part: string;
  path: string;
}

/** A database's place; the cache has none, since what it holds can be fetched again. */
export const databasePlace = (
  { dataDir }: DataFolders,
  name: string
): BackupPlace => ({
  part: join("databases", `${name}.sqlite`),
  path: join(dataDir, `${name}.sqlite`),
});

/**
 * What a backup holds beside the databases: the settings with the windows' picture, and what the
 * user wrote for the agent and its conversations left. Secrets have no place, since the OS key that seals them stays on
 * this computer.
 */
export const filePlaces = ({
  dataDir,
  configDir,
  workspaces,
}: DataFolders): BackupPlace[] => [
  ...["config.json", "mcp.json", "AGENTS.md", "skills", "strategies"].map(
    (name) => ({
      part: join("config", name),
      path: join(configDir, name),
    })
  ),
  { part: WINDOW_PICTURE, path: join(dataDir, WINDOW_PICTURE) },
  { part: "workspaces", path: workspaces },
];

/** Every place of a backup, the databases first. */
export const backupPlaces = (folders: DataFolders): BackupPlace[] => [
  ...[...DRIZZLE_DATABASES, AGENT_DATABASE].map((name) =>
    databasePlace(folders, name)
  ),
  ...filePlaces(folders),
];
