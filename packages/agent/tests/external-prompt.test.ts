import { expect, test } from "vite-plus/test";

import { externalPrompt } from "../src/prompt.ts";

const link = () => "#/";

const SOURCES = {
  links: {
    listing: link,
    research: link,
    reports: "#/",
    account: "#/",
    overview: link,
    strategy: link,
  },
  skills: async () => [],
  instructions: async () => "Answer in haiku.",
};

test("an external agent reads the app's rules, those of its tools and the user's own", async () => {
  const prompt = await externalPrompt(SOURCES, ["# Web\nCite each page.", ""]);

  expect(prompt).toContain("# Orders");
  expect(prompt).toContain("each waits for the user to confirm it");
  expect(prompt).toContain("# Web\nCite each page.");
  expect(prompt).toContain("Answer in haiku.");
  expect(prompt).not.toContain("\n\n\n");
});
