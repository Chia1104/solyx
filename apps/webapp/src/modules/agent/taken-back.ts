import type { TakenBackMessage } from "@solyx/agent/wire";

// Few enough that the bytes of files long since read do not pile up.
const MOST_KEPT = 5;

/**
 * The files of the messages this window last sent to a run going on, by submission. The backend
 * keeps only what the agent reads of a file, so one taken back comes from here.
 */
const sentFiles = new Map<string, readonly File[]>();

/** Keeps a waiting message's files for when it is taken back. */
export function keepSentFiles(submissionId: string, files: readonly File[]) {
  if (files.length === 0) return;

  sentFiles.set(submissionId, files);

  for (const oldest of sentFiles.keys()) {
    if (sentFiles.size <= MOST_KEPT) return;

    sentFiles.delete(oldest);
  }
}

/** What the composer holds again of messages taken back. */
export interface TakenBack {
  text: string;
  files: readonly File[];
  /** The names of files this window no longer holds, as those another one sent. */
  missing: readonly string[];
}

/** Messages taken back while others still wait for the composer, as one with them, which come first. */
export const joinTakenBack = (held: TakenBack, next: TakenBack): TakenBack => ({
  text: `${held.text}\n\n${next.text}`,
  files: [...held.files, ...next.files],
  missing: [...held.missing, ...next.missing],
});

/** Messages taken back, oldest first, as one for the composer; `null` for none. */
export function takeBack(
  messages: readonly TakenBackMessage[]
): TakenBack | null {
  if (messages.length === 0) return null;

  const held = messages.map((message) => {
    const files = sentFiles.get(message.submissionId);

    sentFiles.delete(message.submissionId);

    return { message, files };
  });

  return {
    text: messages.map(({ text }) => text).join("\n\n"),
    files: held.flatMap(({ files }) => files ?? []),
    missing: held.flatMap(({ message, files }) =>
      files ? [] : message.attachments.map(({ name }) => name)
    ),
  };
}
