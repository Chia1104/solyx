import { createInstance } from "i18next";
import { expect, test } from "vite-plus/test";

import { Locale } from "@solyx/api/settings";
import enUS from "@solyx/i18n/desktop/en-US.json" with { type: "json" };

const i18n = createInstance();

await i18n.init({
  lng: Locale.EnUS,
  resources: { [Locale.EnUS]: { translation: enUS } },
});

test.each([
  ["order-form.count.lots", "1 lot", "2 lots"],
  ["order-form.count.shares", "1 share", "2 shares"],
  ["exit-form.days-count", "1 day", "2 days"],
] as const)("%s counts one apart from several", (key, one, several) => {
  expect(i18n.t(key, { count: 1 })).toBe(one);
  expect(i18n.t(key, { count: 2 })).toBe(several);
});

test("a day of one story and a share left over read as one", () => {
  expect(
    i18n.t("news.gauge.day", { date: "12-26", score: 50, count: 1 })
  ).toContain("1 story");
  expect(
    i18n.t("news.gauge.day-unscored", { date: "12-26", count: 1 })
  ).toContain("1 story");
  expect(i18n.t("order-form.odd-left", { count: 1 })).toContain(
    "1 odd share is"
  );
});
