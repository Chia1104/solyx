import { expect, test } from "vite-plus/test";

import { ListingTab } from "@solyx/api/listing-tab";
import { Interval } from "@solyx/core/candles";

import { keptSearch } from "../src/app/listing-address.ts";
import { ResearchPart } from "../src/modules/research/research-part.ts";

test("another listing opens as the last was shown, without that one's revision", () => {
  const shown = {
    tab: ListingTab.Research,
    interval: Interval.OneWeek,
    part: ResearchPart.History,
    revision: 5,
  };

  expect(keptSearch(shown)).toEqual({
    tab: ListingTab.Research,
    interval: Interval.OneWeek,
    part: ResearchPart.History,
  });
});

test("a tab of another page is no listing's", () => {
  expect(keptSearch({ tab: "calendar" })).toEqual({});
});
