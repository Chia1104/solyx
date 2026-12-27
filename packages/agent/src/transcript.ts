import type { Context } from "@earendil-works/chord/context";
import { contentText } from "@earendil-works/pi-ai";
import type { ImageContent } from "@earendil-works/pi-ai";
import type {
  Cursor,
  EntryId,
  EntryRecord,
  HookApi,
  Page,
} from "@earendil-works/pi-durable";
import { escape } from "es-toolkit";

import { AttachmentKind } from "./attachment.ts";
import type { AttachmentView } from "./attachment.ts";
import { AgentToolName } from "./wire.ts";

/**
 * A file as its user message carries it to the model: an image, text short enough to carry, or
 * text too long to, which only its length stands for and `read_attachment` reads.
 */
export type MessageAttachment = AttachmentView & {
  /** A PDF's pages, which its text is set under. */
  pages?: number;
} & (
    | { kind: typeof AttachmentKind.Image; image: ImageContent }
    | { kind: typeof AttachmentKind.Text; text: string }
    | { kind: typeof AttachmentKind.Text; characters: number }
  );

const ATTACHMENT_CLOSE = "</attachment>";

/** A file's tag and, for text short enough to carry, its text; an image rides in its message. */
function attachmentText(attachment: MessageAttachment): string {
  const attributes = Object.entries({
    name: attachment.name,
    path: attachment.path,
    type: attachment.mimeType,
    size: attachment.size,
    pages: attachment.pages,
    characters: "characters" in attachment ? attachment.characters : undefined,
  }).flatMap(([key, value]) =>
    value === undefined ? [] : [` ${key}="${escape(String(value))}"`]
  );

  const tag = `<attachment${attributes.join("")}`;

  if (attachment.kind === AttachmentKind.Image || "characters" in attachment) {
    return `${tag}/>`;
  }

  // A file that closes the tag itself would end its own data early.
  const text = attachment.text.replaceAll(ATTACHMENT_CLOSE, "<\\/attachment>");

  return `${tag}>\n${text}\n${ATTACHMENT_CLOSE}`;
}

/**
 * The files a message carries, as the model reads them after what the user typed: each image's tag,
 * in the order its images ride, and each text file's tag with its text or its length.
 */
export const attachmentsText = (attachments: readonly MessageAttachment[]) =>
  attachments.map(attachmentText).join("\n");

/**
 * What a conversation read, oldest first as `entries` are given: every text a tool returned and
 * every message the user wrote, which is all a quote in it can be the words of.
 */
export function readTexts(entries: readonly EntryRecord[]): string[] {
  return entries.flatMap((entry) =>
    (entry.model ?? []).flatMap((message) => {
      if (message.role === "toolResult") {
        // A task's runs are the model's own earlier replies, which no quote is the words of.
        return message.toolName === AgentToolName.GetTaskRuns
          ? []
          : [contentText(message.content)];
      }

      return message.role === "user" ? [contentText(message.content)] : [];
    })
  );
}

const PAGE = 200;

/**
 * A call's conversation, oldest first, what a compaction no longer shows the model among it; from the
 * entry `first` where one is given.
 */
export async function conversationEntries(
  api: Pick<HookApi, "entries">,
  context: Context,
  first?: EntryId
): Promise<EntryRecord[]> {
  const entries: EntryRecord[] = [];
  let cursor: Cursor | undefined;

  do {
    const page: Page<EntryRecord, Cursor> = await api.entries(
      { order: "ascending", ...(first !== undefined && { minEntryId: first }) },
      PAGE,
      cursor,
      context
    );

    entries.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);

  return entries;
}

/** Everything the call's conversation read, as `readTexts` gives it. */
export const conversationTexts = async (
  api: Pick<HookApi, "entries">,
  context: Context
) => readTexts(await conversationEntries(api, context));
