import { expect, test } from "vite-plus/test";

import { multipleRuns } from "../src/modules/fundamentals/multiple-runs.ts";

const week = (date: string, pe: number | null) => ({ date, pe });

test("weeks without a multiple part the line, each stretch over every week's place", () => {
  expect(
    multipleRuns([
      week("2026-04-06", 20),
      week("2026-04-13", 21),
      week("2026-04-20", null),
      week("2026-04-27", 30),
    ])
  ).toEqual([
    [
      { time: "2026-04-06", value: 20 },
      { time: "2026-04-13", value: 21 },
      { time: "2026-04-20" },
      { time: "2026-04-27" },
    ],
    [
      { time: "2026-04-06" },
      { time: "2026-04-13" },
      { time: "2026-04-20" },
      { time: "2026-04-27", value: 30 },
    ],
  ]);
});

test("weeks that never had a multiple draw no line", () => {
  expect(multipleRuns([])).toEqual([]);
  expect(multipleRuns([week("2026-04-06", null)])).toEqual([]);
});
