import { expect, test } from "vite-plus/test";

import {
  AgentCommand,
  MessagePartKind,
  messageCommand,
  messageParts,
  messageTokens,
} from "../src/wire.ts";

test("a message names the skill it opens with and each code after @, once", () => {
  expect(
    messageTokens(
      "/deep-analysis 比較@2330和 @2454，再看 ＠nvda、@2330 與 @BRK.B."
    )
  ).toEqual({
    skill: "deep-analysis",
    codes: ["2330", "2454", "NVDA", "BRK.B"],
  });
});

test("an address, a slash inside the text and a bare @ name nothing", () => {
  expect(messageTokens("寄到 me@example.com，看 a/b 的 @ 號")).toEqual({
    skill: undefined,
    codes: [],
  });
  expect(messageTokens("/deep-analysis/x")).toEqual({
    skill: undefined,
    codes: [],
  });
});

test("a message is cut into its text, the skill it opens with and the codes it names", () => {
  expect(messageParts(" /deep-analysis 比較@2330和 ＠nvda.")).toEqual([
    { kind: MessagePartKind.Text, text: " " },
    {
      kind: MessagePartKind.Skill,
      text: "/deep-analysis",
      name: "deep-analysis",
    },
    { kind: MessagePartKind.Text, text: " 比較" },
    { kind: MessagePartKind.Listing, text: "@2330", code: "2330" },
    { kind: MessagePartKind.Text, text: "和 " },
    { kind: MessagePartKind.Listing, text: "＠nvda", code: "NVDA" },
    { kind: MessagePartKind.Text, text: "." },
  ]);
  expect(messageParts("no tokens")).toEqual([
    { kind: MessagePartKind.Text, text: "no tokens" },
  ]);
});

test("a leading /compact is the app's command rather than a skill, and what follows guides it", () => {
  expect(messageParts("/compact keep 2330")).toEqual([
    {
      kind: MessagePartKind.Command,
      text: "/compact",
      name: AgentCommand.Compact,
    },
    { kind: MessagePartKind.Text, text: " keep 2330" },
  ]);
  expect(messageTokens("/compact").skill).toBeUndefined();
  expect(messageCommand("/compact keep @2330 ")).toEqual({
    command: AgentCommand.Compact,
    rest: "keep @2330",
  });
  expect(messageCommand("/compacted")).toBeUndefined();
  expect(messageCommand("compact")).toBeUndefined();
});
