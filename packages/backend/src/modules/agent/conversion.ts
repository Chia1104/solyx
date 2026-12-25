import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { noop } from "es-toolkit";
import * as z from "zod";

import { readOldConversations } from "@solyx/agent/conversion";
import type { ImportedConversation } from "@solyx/agent/runtime";
import type { ScheduleStore } from "@solyx/core/schedule";
import { removeDatabase } from "@solyx/db/database-file";
import { errorMessage } from "@solyx/utils/error";

export interface ConversionOptions {
  /** The file the app kept its conversations in before it ran on Motoko. */
  file: string;
  /** Where the conversion notes how far it got, so one cut off goes on where it stopped. */
  progress: string;
  /** The conversations' folders, each named by its conversation's id. */
  workspaces: string;
  schedules: ScheduleStore;
  importConversations(
    conversations: readonly ImportedConversation[]
  ): Promise<Readonly<Record<string, string>>>;
}

const progressSchema = z.object({
  /** Each conversation's session id now, by its id before. */
  sessionIds: z.record(z.string(), z.string()),
  /** The conversation of each scheduled task's last run, by the task, as it stood before. */
  lastRuns: z.record(z.string(), z.string()),
  folders: z.boolean(),
  schedules: z.boolean(),
});

type Progress = z.infer<typeof progressSchema>;

async function readProgress(path: string): Promise<Progress | undefined> {
  if (!existsSync(path)) return undefined;

  return progressSchema.parse(JSON.parse(await readFile(path, "utf8")));
}

/** Writes the progress whole or not at all. */
async function saveProgress(path: string, progress: Progress) {
  await writeFile(`${path}.tmp`, JSON.stringify(progress));
  await rename(`${path}.tmp`, path);
}

/**
 * Moves each conversation's folder to its session's id. Ids before and after are both counted from
 * one, so a folder's new name may be another's old one: every folder moves aside first, and the
 * folders of conversations that did not carry over are left there.
 */
async function moveFolders(
  workspaces: string,
  sessionIds: Readonly<Record<string, string>>
) {
  const aside = `${workspaces}.old`;

  if (!existsSync(aside)) {
    if (existsSync(workspaces)) await rename(workspaces, aside);
    else await mkdir(aside, { recursive: true });
  }

  await mkdir(workspaces, { recursive: true });

  for (const [before, now] of Object.entries(sessionIds)) {
    const folder = join(aside, before);

    if (existsSync(folder)) await rename(folder, join(workspaces, now));
  }
}

/**
 * Has each scheduled task's last run name the session its conversation became, or none where it
 * did not carry over. It goes by the runs as they stood before, so doing it again changes nothing.
 */
function moveLastRuns(schedules: ScheduleStore, progress: Progress) {
  for (const task of schedules.list()) {
    const before = progress.lastRuns[task.id];

    if (before === undefined || !task.lastRun) continue;

    schedules.save({
      ...task,
      lastRun: {
        ...task.lastRun,
        sessionId: progress.sessionIds[before] ?? null,
      },
    });
  }
}

/**
 * Makes the conversations the app kept before it ran on Motoko sessions, with their folders and
 * the scheduled tasks' last runs following them, then deletes the old file. Resolves whether it
 * found one to convert. Each step is noted once done, so a conversion the app's exit cut off goes
 * on at the next start, and nothing else may make a session until it has ended, since an import
 * takes only an instance that holds none of its own.
 */
export async function convertConversations(
  options: ConversionOptions
): Promise<boolean> {
  const { file, workspaces, schedules } = options;
  let progress = await readProgress(options.progress);

  if (!progress) {
    if (!existsSync(file)) return false;

    const sessionIds = await options.importConversations(
      await readOldConversations(file)
    );

    progress = {
      sessionIds,
      lastRuns: Object.fromEntries(
        schedules
          .list()
          .flatMap(({ id, lastRun }) =>
            lastRun?.sessionId == null ? [] : [[id, lastRun.sessionId]]
          )
      ),
      folders: false,
      schedules: false,
    };

    await saveProgress(options.progress, progress);
  }

  if (!progress.folders) {
    await moveFolders(workspaces, progress.sessionIds);
    progress = { ...progress, folders: true };
    await saveProgress(options.progress, progress);
  }

  if (!progress.schedules) {
    moveLastRuns(schedules, progress);
    progress = { ...progress, schedules: true };
    await saveProgress(options.progress, progress);
  }

  await rm(`${workspaces}.old`, { recursive: true, force: true });
  removeDatabase(file);
  await rm(options.progress, { force: true });

  return true;
}

/**
 * Starts the conversion as the app opens. What needs it done, such as a new conversation, waits on
 * the promise, which rejects where it failed: the instance has to stay empty for the next start to
 * try again. A failure is reported once, whether or not anything waits.
 */
export function startConversion({
  onConverted,
  report,
  ...options
}: ConversionOptions & {
  onConverted: () => void;
  report: (error: Error) => void;
}): Promise<void> {
  const converted = convertConversations(options).then(
    (found) => {
      if (found) onConverted();
    },
    (cause) => {
      const error = new Error(
        `The conversations from before this version could not be carried over: ${errorMessage(cause)}. Start Solyx again to retry.`,
        { cause }
      );

      report(error);

      throw error;
    }
  );

  converted.catch(noop);

  return converted;
}
