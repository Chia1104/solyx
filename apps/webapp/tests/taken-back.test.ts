import { expect, test } from "vite-plus/test";

import { useAgentStore } from "../src/modules/agent/agent-store.ts";
import { keepSentFiles, takeBack } from "../src/modules/agent/taken-back.ts";

const message = (submissionId: string, text: string, ...names: string[]) => ({
  submissionId,
  text,
  attachments: names.map((name) => ({ name, mimeType: "text/csv", size: 1 })),
});

test("messages taken back come as one, with the files this window sent and the names of those it did not", () => {
  const fills = new File(["a"], "fills.csv");

  keepSentFiles("1", [fills]);

  expect(
    takeBack([message("1", "One", "fills.csv"), message("2", "Two", "b.csv")])
  ).toEqual({ text: "One\n\nTwo", files: [fills], missing: ["b.csv"] });
  expect(takeBack([])).toBeNull();
});

test("what is taken back before the composer took the last adds to it", () => {
  const { addTakenBack, clearTakenBack } = useAgentStore.getState();
  const held = () => useAgentStore.getState().takenBack;

  addTakenBack(takeBack([message("3", "One", "a.csv")]));
  addTakenBack(null);
  addTakenBack(takeBack([message("4", "Two", "b.csv")]));

  expect(held()).toEqual({
    text: "One\n\nTwo",
    files: [],
    missing: ["a.csv", "b.csv"],
  });

  clearTakenBack();
  expect(held()).toBeNull();
});

test("only the files of the last few messages stay in memory", () => {
  for (let at = 0; at < 6; at++) {
    keepSentFiles(`m${at}`, [new File(["a"], "fills.csv")]);
  }

  expect(takeBack([message("m0", "Old", "fills.csv")])?.missing).toEqual([
    "fills.csv",
  ]);
  expect(takeBack([message("m1", "Kept", "fills.csv")])?.files).toHaveLength(1);
});
