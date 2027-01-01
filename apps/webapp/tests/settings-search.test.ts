import { createInstance } from "i18next";
import { expect, test } from "vite-plus/test";

import { Locale } from "@solyx/api/settings";
import { SettingsSection } from "@solyx/api/settings-section";
import enUS from "@solyx/i18n/desktop/en-US.json" with { type: "json" };
import zhTW from "@solyx/i18n/desktop/zh-TW.json" with { type: "json" };

import { createSettingsSearch } from "../src/modules/settings/settings-index.ts";

const i18n = createInstance();

await i18n.init({
  lng: Locale.ZhTW,
  resources: {
    [Locale.EnUS]: { translation: enUS },
    [Locale.ZhTW]: { translation: zhTW },
  },
});

const search = createSettingsSearch({
  languages: [i18n.getFixedT(Locale.ZhTW), i18n.getFixedT(Locale.EnUS)],
  agentProviders: ["Anthropic", "OpenAI"],
  otherAgentProviders: ["xAI"],
  externalAgents: ["Claude Code"],
  isMac: true,
});

const names = (query: string) => search(query).map(({ name }) => name);

test("finds a setting by its name, by a choice and by what people call it", () => {
  expect(names("圓角")).toEqual(["全域圓角"]);
  expect(names("玻璃")).toEqual(["背景"]);
  expect(names("深色模式")).toEqual(["主題"]);
});

test("finds a setting by its name in the other language, shown in this one", () => {
  expect(search("DARK")[0]).toMatchObject({
    name: "主題",
    target: "主題",
    place: ["一般", "深色"],
  });
});

test("a setting's own name comes before a choice another one offers", () => {
  expect(names("背景")[0]).toBe("背景");
  expect(names("新聞")[0]).toBe("新聞合併");
});

test("every word has to match, and a section only narrows what its settings answer", () => {
  expect(names("儲存 新聞")).toEqual(["新聞", "新聞保留期限"]);
  expect(names("exa 金鑰")).toEqual(["Exa"]);
  expect(names("端點 決策")[0]).toBe("端點");
  expect(names("外星人")).toEqual([]);
  expect(names("  ")).toEqual([]);
});

test("a word of one or two letters has to start another", () => {
  expect(names("帳號 id")).toEqual(["決策模型"]);
  expect(names("s3")).toEqual(["備份位置"]);
});

test("a provider not added yet is found where it is added", () => {
  expect(search("xai")).toMatchObject([
    { name: "新增供應商", place: ["模型", "xAI"] },
  ]);
});

test("an external agent is found in the part of the page that lists them", () => {
  expect(search("claude code")).toMatchObject([
    { name: "外部 Agent", place: ["模型", "Claude Code"] },
  ]);
});

test("a section opens as a whole, and a provider as its tile", () => {
  expect(search("mcp")).toEqual([
    expect.objectContaining({ section: SettingsSection.Mcp, target: null }),
  ]);

  expect(
    search("openai").map(({ section, target }) => [section, target])
  ).toEqual([
    [SettingsSection.Models, "OpenAI"],
    [SettingsSection.Decisions, "OpenAI"],
    [SettingsSection.Embeddings, "向量來源"],
  ]);
});

test("no two settings of one section share the name its page finds them by", () => {
  // Every name has a Latin letter in one of the languages.
  const all = new Map(
    [..."abcdefghijklmnopqrstuvwxyz"]
      .flatMap(search)
      .filter(({ target }) => target !== null)
      .map(({ id, section, target }) => [id, `${section} ${target}`])
  );

  expect(new Set(all.values()).size).toBe(all.size);
});
