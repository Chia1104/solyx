import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackRouter from "@tanstack/react-router";
import { createIncrementalLexer } from "deltadown";
import { expect, test, vi } from "vite-plus/test";

import { AgentMarkdown } from "../src/modules/agent/agent-markdown.tsx";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof TanstackRouter>()),
  useNavigate: () => vi.fn(),
}));

vi.mock("../src/modules/agent/agent-link-dialog.tsx", () => ({
  AgentLinkDialog: ({ href }: { href: string }) => `(asks for ${href})`,
}));

vi.mock("../src/app/theme.ts", () => ({
  useColorScheme: () => "light",
  usePaletteColors: () => ({}),
}));

vi.mock("../src/modules/market/price-colors.ts", () => ({
  useDirectionColors: () => ({ rise: {}, fall: {} }),
}));

vi.stubGlobal("document", { documentElement: {}, body: {} });

vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));

const draw = (text: string, streaming = false) =>
  renderToStaticMarkup(createElement(AgentMarkdown, { text, streaming }));

/** What a reply reads as, without its elements. */
const words = (text: string, streaming = false) =>
  draw(text, streaming).replaceAll(/<[^>]*>/g, "");

test("marked is a release deltadown reads piece by piece", () => {
  expect(createIncrementalLexer().incremental).toBe(true);
});

test("Chinese text keeps its emphasis, its ranges and the end of its addresses", () => {
  expect(draw("**「重點」**是這個")).toContain(
    "<strong>「重點」</strong>是這個"
  );
  expect(words("今天 5~8 元，明天 6~9 元")).toBe("今天 5~8 元，明天 6~9 元");

  expect(words("見 https://example.com/a，然後繼續")).toBe(
    "見 https://example.com/a(asks for https://example.com/a)，然後繼續"
  );
});

test("a reply never loads an image or links past https and the app", () => {
  const image = draw("![chart](https://example.com/p.png)");

  expect(image).not.toContain("<img");
  expect(image).toContain("(asks for https://example.com/p.png)");

  for (const href of [
    "javascript:alert(1)",
    "http://example.com",
    "//example.com",
  ]) {
    const link = draw(`[here](${href})`);

    expect(link).toContain("here");
    expect(link).not.toMatch(/<a |<button|asks for/);
  }
});

test("a table shows no pipes while its rows are written", () => {
  const text = "| 代號 | 收盤 |\n| --- | ---: |\n| 2330 | **1,045** |";

  for (let end = 1; end < text.length; end++) {
    expect(words(text.slice(0, end), true)).not.toMatch(/[|*]/);
  }
});

test("a canvas waits for its fence to close, or for the reply to end", () => {
  const open = "```html\n<p>1</p>";

  expect(draw(open, true)).not.toContain("<iframe");
  expect(draw(`${open}\n\`\`\``, true)).toContain("<iframe");
  expect(draw(open)).toContain("<iframe");
});

test("a block nested too deep shows as plain text beside the rest of the reply", () => {
  for (const deep of [
    `${">".repeat(300)}x`,
    `${"- ".repeat(300)}x`,
    `${"<b>".repeat(300)}x`,
  ]) {
    const reply = draw(`${deep}\n\n**after**`);

    expect(reply).not.toMatch(/<(blockquote|ul|b)\b/);
    expect(reply).toContain("<strong>after</strong>");
  }

  expect(draw(">>> quoted")).toContain("<blockquote");
});

test("a footnote nested too deep shows as plain text in the notes", () => {
  const reply = draw(
    `see[^1] and[^2]\n\n[^1]: ${">".repeat(300)}x\n\n[^2]: **after**`
  );

  expect(reply).not.toContain("<blockquote");
  expect(reply).toContain("<strong>after</strong>");
  expect(reply.match(/<li/g)).toHaveLength(2);
});
