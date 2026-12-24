import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import { contentText } from "@earendil-works/pi-ai";
import type { ToolExecutionApi } from "@earendil-works/pi-durable";
import { expect, test, vi } from "vite-plus/test";

import { Market } from "@solyx/core/market";
import { TimePrecision } from "@solyx/core/news";
import { ThemeDesk } from "@solyx/core/theme";
import type {
  SignpostReading,
  Theme,
  ThemeItem,
  ThemeStore,
} from "@solyx/core/theme";
import { MINUTE_MS, HOUR_MS } from "@solyx/utils/date";

import { createThemeTools } from "../src/themes.ts";
import { AgentToolName } from "../src/wire.ts";

import { callTool } from "./fixtures/tool.ts";
import type { ToolArguments } from "./fixtures/tool.ts";

const AT = Date.parse("2026-10-10T09:00:00+08:00");

const OUTBREAK = {
  title: "Outbreak near the border",
  thesis: "A wider outbreak could close ports and slow shipping.",
  queries: ["outbreak border", "疫情 邊境"],
  signposts: ["Cases are confirmed in a second country."],
  listings: [
    {
      symbol: { market: Market.TW, symbol: "2603" },
      exposure: "Port closures cut its sailings.",
    },
  ],
};

function memoryStore(): ThemeStore {
  const themes = new Map<string, Theme>();
  const items = new Map<string, ThemeItem[]>();
  const readings = new Map<string, SignpostReading[]>();
  const collected = new Map<string, number>();

  return {
    list: () => [...themes.values()],
    get: (id) => themes.get(id),
    save: (theme) => void themes.set(theme.id, theme),
    remove: (id) => void themes.delete(id),
    items: (themeId, limit) =>
      (items.get(themeId) ?? []).toReversed().slice(0, limit),
    addItems: (themeId, found) =>
      void items.set(themeId, [...(items.get(themeId) ?? []), ...found]),
    readings: (themeId) => readings.get(themeId) ?? [],
    addReading: (themeId, reading) =>
      void readings.set(themeId, [...(readings.get(themeId) ?? []), reading]),
    collectedAt: (themeId) => collected.get(themeId) ?? null,
    markCollected: (themeId, at) => void collected.set(themeId, at),
  };
}

/** A call's api as pi-durable hands it to a tool, keeping the call's memo between runs. */
function callApi(): ToolExecutionApi {
  const memos = new Map<string, JsonValue>();

  // SAFETY: the theme tools read only the call's memo while what they show has no address to note.
  return {
    conversationId: 7,
    callId: "call-1",
    async memo(name: string, ...rest: [Context] | [JsonValue, Context]) {
      if (rest.length === 2 && !memos.has(name)) memos.set(name, rest[0]);

      return memos.get(name);
    },
  } as ToolExecutionApi;
}

function setup() {
  const store = memoryStore();
  const clock = { now: AT };

  const desk = new ThemeDesk({
    store,
    auditor: async () => ({
      audit: async () => ({ model: "jev", supported: 0.9 }),
    }),
    now: () => clock.now,
  });

  const asked = vi.fn();
  const api = callApi();

  // The host's search, as its themes module makes it: what it finds goes to the desk.
  const search = vi.fn(async (id: string) => {
    await desk.take(id, [
      {
        id: `found-${clock.now}`,
        url: null,
        title: "Ports close on both sides",
        snippet: "",
        site: "news.test",
        published: {
          at: new Date(clock.now),
          precision: TimePrecision.Minute,
        },
        foundAt: clock.now,
      },
    ]);
  });

  const themes = createThemeTools({ desk, search, now: () => clock.now });

  const { tools = [] } = themes.extension((tool, checks) => ({
    ...tool,
    async execute(params, toolApi, context) {
      const answer = await checks?.first?.(params, toolApi, context);

      if (answer) return answer;

      asked(params);

      return tool.execute(params, toolApi, context);
    },
  }));

  async function run(name: AgentToolName, params: ToolArguments) {
    if (name !== AgentToolName.SaveTheme) {
      return callTool(themes.tools, name, params);
    }

    const tool = tools.find((candidate) => candidate.name === name);

    if (!tool) throw new Error(`No tool ${name}`);

    const result = await tool.execute(params, api, BACKGROUND_CONTEXT);

    return { text: contentText(result.output ?? []), details: result.details };
  }

  return { run, desk, asked, search, clock };
}

test("themes read with why they matter, what they could reach and what watching them found", async () => {
  const { run, desk } = setup();

  expect((await run(AgentToolName.GetThemes, {})).text).toBe(
    "The user watches no themes yet."
  );

  const { id } = desk.save(OUTBREAK, "outbreak");

  await desk.take(id, [
    {
      id: "spread",
      url: null,
      title: "Cases confirmed across the border",
      snippet: "",
      site: "news.test",
      published: {
        at: new Date("2026-10-09T02:00:00Z"),
        precision: TimePrecision.Minute,
      },
      foundAt: AT,
    },
  ]);

  const { text, details } = await run(AgentToolName.GetThemes, {});

  expect(text.split("\n")).toEqual([
    "## Outbreak near the border (id outbreak)",
    "A wider outbreak could close ports and slow shipping.",
    "Listings it could reach:",
    "- TW 2603: Port closures cut its sailings.",
    "Signposts:",
    "- Cases are confirmed in a second country.",
    "Searched for: outbreak border; 疫情 邊境",
    "Last searched 2026-10-10.",
    "News a decisions model read as stating a signpost; read the item before you rely on it:",
    '- "Cases are confirmed in a second country.": 2026-10-09 news.test: Cases confirmed across the border (read as stated, 0.90)',
    "Found last:",
    "- 2026-10-09 news.test: Cases confirmed across the border",
  ]);
  expect(details).toEqual({ themes: 1 });
});

test("a theme is kept once the user allows it, and the call's second run writes the same one", async () => {
  const { run, desk, asked } = setup();

  const first = await run(AgentToolName.SaveTheme, OUTBREAK);
  const again = await run(AgentToolName.SaveTheme, OUTBREAK);

  expect(first.text).toMatch(/^Kept theme \w+, "Outbreak near the border"\.$/);
  expect(again.details).toEqual(first.details);
  expect(desk.list()).toHaveLength(1);
  expect(asked).toHaveBeenCalledTimes(2);
});

test("a theme is written again under its id, and an id no theme has is refused before the user is asked", async () => {
  const { run, desk, asked } = setup();

  desk.save(OUTBREAK, "outbreak");

  expect(
    await run(AgentToolName.SaveTheme, {
      ...OUTBREAK,
      id: "outbreak",
      thesis: "It is spreading.",
    })
  ).toMatchObject({
    text: 'Wrote theme outbreak, "Outbreak near the border".',
  });
  expect(desk.list()[0].theme.thesis).toBe("It is spreading.");

  asked.mockClear();

  await expect(
    run(AgentToolName.SaveTheme, { ...OUTBREAK, id: "gone" })
  ).rejects.toThrow("No theme has the id gone");
  expect(asked).not.toHaveBeenCalled();
});

test("a theme removed while its rewrite waits for the user is not kept again", async () => {
  const { run, desk, asked } = setup();

  desk.save(OUTBREAK, "outbreak");
  asked.mockImplementation(() => desk.remove("outbreak"));

  await expect(
    run(AgentToolName.SaveTheme, { ...OUTBREAK, id: "outbreak" })
  ).rejects.toThrow("No theme has the id outbreak");
  expect(desk.list()).toEqual([]);
});

test("a theme is searched now, and asked again within the hour answers with what that search found", async () => {
  const { run, desk, search, clock } = setup();

  desk.save(OUTBREAK, "outbreak");

  const first = await run(AgentToolName.SearchTheme, { id: "outbreak" });

  expect(search).toHaveBeenCalledWith("outbreak");
  expect(first.text.split("\n").slice(0, 2)).toEqual([
    "Searched now.",
    "## Outbreak near the border (id outbreak)",
  ]);
  expect(first.text).toContain(
    "- 2026-10-10 news.test: Ports close on both sides"
  );
  expect(first.details).toEqual({ id: "outbreak" });

  clock.now = AT + 59 * MINUTE_MS;

  const soon = await run(AgentToolName.SearchTheme, { id: "outbreak" });

  expect(soon.text.split("\n")[0]).toBe(
    "Searched 59 minutes ago, and a theme is searched at most once an hour, so this is what that search found."
  );
  expect(search).toHaveBeenCalledOnce();

  clock.now = AT + HOUR_MS;

  expect(
    (await run(AgentToolName.SearchTheme, { id: "outbreak" })).text
  ).toMatch(/^Searched now\./);
  expect(search).toHaveBeenCalledTimes(2);
});

test("a search nothing answered says so, and a theme that is not there is refused", async () => {
  const { run, desk, search } = setup();

  desk.save(OUTBREAK, "outbreak");
  search.mockResolvedValueOnce(undefined);

  expect(
    (await run(AgentToolName.SearchTheme, { id: "outbreak" })).text.split("\n")
  ).toEqual(
    expect.arrayContaining([
      "The search could not be made: the web search answered none of the theme's queries. This is the theme as it stood.",
      "Not searched yet.",
    ])
  );
  await expect(run(AgentToolName.SearchTheme, { id: "gone" })).rejects.toThrow(
    "No theme has the id gone"
  );
});
