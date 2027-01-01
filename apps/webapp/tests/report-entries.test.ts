import { expect, test } from "vite-plus/test";

import { ResearchScope } from "@solyx/api/research-scope";
import { EventTiming } from "@solyx/core/calendar";
import { Market } from "@solyx/core/market";
import { ReportStance } from "@solyx/core/report";
import type { ReportEntry } from "@solyx/core/research";
import { DAY_MS } from "@solyx/utils/date";

import {
  CHANGED_DAYS,
  scopedEntries,
} from "../src/modules/research/report-entries.ts";

const NOW = Date.parse("2026-12-31T00:00:00Z");

const entry = (
  market: Market,
  symbol: string,
  viewAge: number,
  passedEvents: ReportEntry["passedEvents"] = []
): ReportEntry => ({
  report: {
    symbol: { market, symbol },
    revision: 1,
    revisedAt: NOW,
    financialsThrough: null,
    stance: ReportStance.Neutral,
    thesis: "",
    drivers: [],
    risks: [],
    falsifiers: [],
    valuation: null,
    events: [],
    sections: {},
  },
  signals: [],
  passedEvents,
  view: {
    revision: 1,
    revisedAt: NOW - viewAge * DAY_MS,
    stance: ReportStance.Neutral,
    parts: [],
    sections: [],
    view: true,
  },
  openForecasts: 0,
});

const passed = {
  date: "2026-12-01",
  label: "Call",
  timing: EventTiming.Set,
  source: "",
  quote: "",
  support: null,
};

const entries = [
  entry(Market.TW, "2330", 1),
  entry(Market.TW, "2317", CHANGED_DAYS + 1, [passed]),
  entry(Market.US, "NVDA", CHANGED_DAYS),
];

const listed = (scope: ResearchScope, market: Market | null = null) =>
  scopedEntries(entries, scope, market, NOW).map(
    ({ report }) => report.symbol.symbol
  );

test("the research page lists every report, those with something to take in, or those whose view is recent", () => {
  expect(listed(ResearchScope.All)).toEqual(["2330", "2317", "NVDA"]);
  expect(listed(ResearchScope.Waiting)).toEqual(["2317"]);
  expect(listed(ResearchScope.Changed)).toEqual(["2330", "NVDA"]);
  expect(listed(ResearchScope.Changed, Market.US)).toEqual(["NVDA"]);
});
