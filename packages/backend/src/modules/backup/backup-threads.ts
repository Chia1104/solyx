import { runOnce } from "../../one-shot-thread.ts";
import { BackupJob } from "../../worker/backup-protocol.ts";
import type {
  BackupAnswers,
  BackupEngine,
  BackupReply,
  BackupRequest,
} from "../../worker/backup-protocol.ts";

import { fromJobFailure } from "./backup-jobs.ts";

/**
 * Runs each job of a backup or a restore in a worker thread of its own, started from `entry`,
 * which ends with its job, so nothing of it stays in memory between backups. The main process's
 * event loop, which every window, the scheduler and the order desk share, only waits for the
 * answer.
 */
export function createBackupThreads(entry: URL): BackupEngine {
  async function run<Job extends BackupJob>(
    request: Extract<BackupRequest, { job: Job }>
  ): Promise<BackupAnswers[Job]> {
    const reply = await runOnce<BackupReply>(entry, request, { job: "backup" });

    if ("failure" in reply) throw fromJobFailure(reply.failure);

    // SAFETY: a thread answers the job it was started for with that job's own answer.
    return reply.answer as BackupAnswers[Job];
  }

  return {
    backUp: (options) => run({ job: BackupJob.BackUp, options }),
    backUpIfChanged: (options) =>
      run({ job: BackupJob.BackUpIfChanged, options }),
    list: (options) => run({ job: BackupJob.List, options }),
    restore: (options) => run({ job: BackupJob.Restore, options }),
  };
}
