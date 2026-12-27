import { expect, test } from "vite-plus/test";

import { monthEnds } from "../src/modules/fundamentals/month-ends.ts";

const dated = (...dates: string[]) => dates.map((date) => ({ date }));

test("each month keeps its last snapshot, the newest months alone", () => {
  expect(
    monthEnds(
      dated(
        "2025-12-05",
        "2025-12-26",
        "2026-01-02",
        "2026-01-30",
        "2026-03-06"
      ),
      2
    )
  ).toEqual(dated("2026-01-30", "2026-03-06"));
  expect(monthEnds([], 2)).toEqual([]);
});
