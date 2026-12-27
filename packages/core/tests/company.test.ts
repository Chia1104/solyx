import { expect, test } from "vite-plus/test";

import {
  INDUSTRY_PEERS,
  RankedFigure,
  industryStanding,
} from "../src/company.ts";
import type { IndustryMember } from "../src/company.ts";

const DATE = "2026-12-24";

const member = (
  symbol: string,
  shares: number | null,
  move: { close: number; change: number | null; date?: string } | null,
  rest: Partial<Pick<IndustryMember, "dividends" | "figures">> = {}
): IndustryMember => ({
  symbol,
  name: symbol,
  shares,
  session: move && { date: DATE, ...move },
  dividends: null,
  figures: {},
  ...rest,
});

const standing = (symbol: string, members: IndustryMember[]) =>
  industryStanding(symbol, {
    name: "Chips",
    members,
    sessionsListed: true,
    revenueMonth: null,
  });

test("a company's place counts only those with the figure, ties sharing one, and a figure nobody has is left out", () => {
  const members = [
    member(
      "A",
      10,
      { close: 100, change: 0 },
      {
        figures: { [RankedFigure.NetIncome]: 5 },
      }
    ),
    member(
      "B",
      10,
      { close: 100, change: 0 },
      {
        figures: { [RankedFigure.NetIncome]: -1 },
      }
    ),
    member("C", 30, { close: 100, change: 0 }),
    member("D", null, { close: 100, change: 0 }),
  ];

  expect(standing("B", members)?.ranks).toEqual([
    { figure: RankedFigure.MarketValue, value: 1000, place: 2, of: 3 },
    { figure: RankedFigure.NetIncome, value: -1, place: 2, of: 2 },
  ]);
  expect(standing("D", members)?.ranks[0]).toMatchObject({
    value: null,
    place: null,
    of: 3,
  });
  expect(standing("Z", members)).toBeNull();
});

test("a dividend yield is what a share was paid over its close where the source gives none itself", () => {
  const members = [
    member("A", 1, { close: 50, change: 0 }, { dividends: 1 }),
    member("B", 1, null, { dividends: 1 }),
    member(
      "C",
      1,
      { close: 50, change: 0 },
      {
        figures: { [RankedFigure.DividendYield]: 0.04 },
      }
    ),
  ];

  expect(standing("A", members)?.ranks.at(-1)).toEqual({
    figure: RankedFigure.DividendYield,
    value: 0.02,
    place: 2,
    of: 2,
  });
});

test("an industry moves by its market value, and only by what traded in its newest session", () => {
  const { session } =
    standing("A", [
      // Up a tenth, at 900 before.
      member("A", 9, { close: 110, change: 10 }),
      // Down 5% exactly, which opens the band above it.
      member("B", 1, { close: 95, change: -5 }),
      member("C", null, { close: 101, change: 1 }),
      member("D", 1, { close: 100, change: 0 }),
      member("E", 1, { close: 200, change: 100, date: "2026-12-23" }),
      member("F", 1, null),
    ]) ?? {};

  expect(session).toEqual({
    date: DATE,
    percent: 85 / 1100,
    up: 2,
    down: 1,
    flat: 1,
    bands: [
      { from: 0.07, up: 1, down: 0 },
      { from: 0.05, up: 0, down: 1 },
      { from: 0.03, up: 0, down: 0 },
      { from: 0, up: 1, down: 0 },
    ],
  });
});

test("a company that did not trade in the industry's session, or went ex in it, keeps its place without a move", () => {
  const { session, peers } =
    standing("A", [
      member("A", 1, { close: 110, change: 10 }),
      member("EX", 3, { close: 100, change: null }),
      member("HALTED", 2, { close: 100, change: 50, date: "2026-12-23" }),
    ]) ?? {};

  expect(session).toMatchObject({ percent: 0.1, up: 1, down: 0, flat: 0 });
  expect(peers).toMatchObject([
    { symbol: "EX", place: 1, percent: null },
    { symbol: "HALTED", place: 2, percent: null },
    { symbol: "A", place: 3, percent: 0.1 },
  ]);
});

test("an industry's largest are named with the company itself where it falls below them", () => {
  const members = Array.from({ length: INDUSTRY_PEERS + 5 }, (_, index) =>
    member(`S${index + 1}`, 100 - index, { close: 10, change: 0 })
  );

  const peers = standing("S14", members)?.peers ?? [];

  expect(peers.map(({ place }) => place)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 14,
  ]);
  expect(peers.at(-1)?.symbol).toBe("S14");
});

test("an industry with no session to read still ranks what it can", () => {
  expect(
    standing("A", [
      member("A", 1, null, { figures: { [RankedFigure.NetIncome]: 5 } }),
    ])
  ).toMatchObject({
    session: null,
    peers: [],
    ranks: [{ figure: RankedFigure.NetIncome, place: 1, of: 1 }],
  });
});
