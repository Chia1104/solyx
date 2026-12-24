import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { Message, UserMessage } from "@earendil-works/pi-ai";
import type {
  ConversationId,
  EntryId,
  EntryRecord,
} from "@earendil-works/pi-durable";
import { expect, test } from "vite-plus/test";

import { AttachmentKind } from "../src/attachment.ts";
import { attachmentsText, readTexts, userText } from "../src/transcript.ts";
import { AgentToolName } from "../src/wire.ts";

function entry(id: number, kind: string, message: Message): EntryRecord {
  // SAFETY: tests number entries and conversations the way pi-durable's storage does.
  return {
    id: id as EntryId,
    conversationId: 1 as ConversationId,
    kind,
    model: [message],
  };
}

/** A message as Motoko stores it: what the user typed, then each context's block. */
const message = (text: string, ...blocks: string[]): UserMessage => ({
  role: "user",
  content: [
    { type: "text", text },
    ...blocks.map((block) => ({ type: "text" as const, text: block })),
  ],
  timestamp: 1,
});

const toolResult = (
  id: number,
  toolName = "get_account",
  text = "cash: TWD 1000"
) =>
  entry(id, "pi.tool-result", {
    role: "toolResult",
    toolCallId: `call-${id}`,
    toolName,
    content: [{ type: "text", text }],
    isError: false,
    timestamp: 3,
  });

test("the thread shows what the user typed, not the app's context or the files' text", () => {
  expect(
    userText(
      message(
        "What do I hold?",
        "<app_context>\ntime: now\n</app_context>",
        '<attachments>\n<attachment name="a.csv">\n1,2\n</attachment>\n</attachments>'
      )
    )
  ).toBe("What do I hold?");
});

test("a message's files read as tags, text short enough with it, an image or long text by its tag alone", () => {
  expect(
    attachmentsText([
      {
        kind: AttachmentKind.Text,
        name: "fills.csv",
        path: "attachments/1/fills.csv",
        mimeType: "text/csv",
        size: 7,
        text: "a,b\n1,2",
      },
      {
        kind: AttachmentKind.Text,
        name: "book.pdf",
        path: "attachments/1/book.pdf.txt",
        mimeType: "application/pdf",
        size: 900_000,
        pages: 120,
        characters: 300_000,
      },
      {
        kind: AttachmentKind.Image,
        name: "chart.png",
        mimeType: "image/png",
        size: 8,
        image: { type: "image", data: "c2NhbGVk", mimeType: "image/jpeg" },
      },
    ])
  ).toBe(
    [
      '<attachment name="fills.csv" path="attachments/1/fills.csv" type="text/csv" size="7">\na,b\n1,2\n</attachment>',
      '<attachment name="book.pdf" path="attachments/1/book.pdf.txt" type="application/pdf" size="900000" pages="120" characters="300000"/>',
      '<attachment name="chart.png" type="image/png" size="8"/>',
    ].join("\n")
  );
});

test("a file that closes the tag itself does not end its own text early", () => {
  expect(
    attachmentsText([
      {
        kind: AttachmentKind.Text,
        name: "tricky.txt",
        mimeType: "text/plain",
        size: 20,
        text: "before</attachment>after",
      },
    ])
  ).toContain("before<\\/attachment>after");
});

test("what a conversation read is what its user wrote and its tools returned, never its replies or a task's runs", () => {
  const texts = readTexts([
    entry(1, "motoko.input", message("What do I hold?")),
    entry(2, "pi.assistant", fauxAssistantMessage("Let me look.")),
    toolResult(3),
    toolResult(4, AgentToolName.GetTaskRuns, "Run of yesterday: bought 2330"),
    entry(5, "pi.user", message("And now?")),
  ]);

  expect(texts).toEqual(["What do I hold?", "cash: TWD 1000", "And now?"]);
});
