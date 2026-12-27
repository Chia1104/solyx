import { BinaryReader, BinaryWriter, WireType } from "@bufbuild/protobuf/wire";
import { expect, test } from "vite-plus/test";

import { RankedFigure } from "@solyx/core/company";
import { EstimatedLine } from "@solyx/core/estimates";
import { Market, exchangeMidnight } from "@solyx/core/market";
import {
  INVALID_SYMBOL,
  LongbridgeError,
  createLongbridge,
} from "@solyx/longbridge/client";
import { Command } from "@solyx/longbridge/wire";

import { createLongbridgeFundamentals } from "../src/longbridge.ts";

const APPLE = { market: Market.US, symbol: "AAPL" };

const TOKEN = "hk_access";

/** UTC seconds of New York's midnight starting `date`, as Longbridge dates a period's last day. */
const periodEnd = (date: string) => String(exchangeMidnight(Market.US, date));

interface Line {
  field: string;
  /** `value` is null only in an answer that does not read. */
  values: { period: string; date: string; value: string | null }[];
}

/** A report as Longbridge groups it: lines under indicators under a kind. */
const report = (kind: string, lines: Line[]) => ({
  list: {
    [kind]: {
      indicators: lines.map(({ field, values }) => ({
        title: field,
        currency: "USD",
        accounts: [
          {
            field,
            name: field,
            values: values.map(({ period, date, value }) => ({
              period,
              year: Number(period.slice(-4)),
              fp_end: periodEnd(date),
              value,
              ratio: "",
              yoy: "",
            })),
          },
        ],
      })),
    },
  },
});

const action = (id: string, kind: string, date: string, desc = "") => ({
  id,
  action: kind,
  act_type: "",
  act_desc: desc,
  date,
  date_type: "",
  date_zone: "EST",
});

/** What the fake server answers each of Longbridge's paths with; a refusal as an error. */
interface Answers {
  statements?: { list: object[] } | Error;
  reports?: ReturnType<typeof report> | Error;
  dividends?: { list: object[] };
  actions?: { items: object[] };
  consensus?: { list: object[]; currency: string };
  opinion?: object;
  overview?: object;
  officers?: { professional_list: object[] };
  segments?: object;
  segmentHistory?: { historical: object[] };
  industry?: { industry_name: string; items: object[] };
  /** What the quote server answers its command with, given the symbols asked for. */
  quoteServer?: (symbols: string[]) => Uint8Array;
}

/** The symbols a request to the quote server names. */
function symbolsOf(body: Uint8Array): string[] {
  const reader = new BinaryReader(body);
  const symbols: string[] = [];

  while (reader.pos < reader.len) {
    reader.tag();
    symbols.push(reader.string());
  }

  return symbols;
}

/** What the quote server answers of listings, each with its shares and a share's figures as text. */
function staticInfos(
  infos: Record<
    string,
    { shares: number; eps: string; bps: string; dividend: string }
  >
) {
  const writer = new BinaryWriter();

  for (const [symbol, { shares, eps, bps, dividend }] of Object.entries(
    infos
  )) {
    writer
      .tag(1, WireType.LengthDelimited)
      .fork()
      .tag(1, WireType.LengthDelimited)
      .string(symbol)
      .tag(9, WireType.Varint)
      .int64(shares)
      .tag(13, WireType.LengthDelimited)
      .string(eps)
      .tag(14, WireType.LengthDelimited)
      .string(bps)
      .tag(15, WireType.LengthDelimited)
      .string(dividend)
      .join();
  }

  return writer.finish();
}

/** Answers each path with its data in Longbridge's envelope, and records what was asked. */
function fakeLongbridge(answers: Answers) {
  const asked: {
    path: string;
    params: Record<string, string>;
    language: string | null;
  }[] = [];

  const byPath = new Map<string, object | undefined>([
    ["/v1/quote/financial-reports", answers.reports],
    ["/v1/quote/financials/statements", answers.statements],
    ["/v1/quote/dividends", answers.dividends],
    ["/v1/quote/company-act", answers.actions],
    ["/v1/quote/financial-consensus-detail", answers.consensus],
    ["/v1/quote/institution-ratings/detail", answers.opinion],
    ["/v1/quote/comp-overview", answers.overview],
    ["/v1/quote/company-professionals", answers.officers],
    ["/v1/quote/fundamentals/business-segments", answers.segments],
    [
      "/v1/quote/fundamentals/business-segments/history",
      answers.segmentHistory,
    ],
    ["/v1/quote/institution-ratings/industry-rank", answers.industry],
  ]);

  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);

    asked.push({
      path: url.pathname,
      params: Object.fromEntries(url.searchParams),
      language: request.headers.get("accept-language"),
    });

    const answer = byPath.get(url.pathname);

    return Response.json(
      answer instanceof Error
        ? { code: 301_600, message: answer.message, data: null }
        : { code: 0, message: "success", data: answer }
    );
  };

  return {
    asked,
    longbridge: createLongbridgeFundamentals({
      api: {
        read: createLongbridge({ accessToken: async () => TOKEN, fetch }).read,
        request: async (command, body) => {
          expect(command).toBe(Command.QuerySecurityStaticInfo);

          return answers.quoteServer?.(symbolsOf(body)) ?? new Uint8Array();
        },
      },
      now: () => new Date("2026-08-15T01:00:00Z"),
    }),
  };
}

/** A quarter's income statement in full, its lines under a heading, as Longbridge lays it out. */
const inFull = (fp_end: string, lines: Record<string, string>) => ({
  ff_year: Number(fp_end.slice(0, 4)),
  fp_end,
  fields: [
    { name: "Expenses", field: "", level: 1, value: "", yoy: "" },
    ...Object.entries(lines).map(([field, value]) => ({
      name: field,
      field,
      level: 2,
      value,
      yoy: "",
    })),
  ],
});

const RELEASES = {
  items: [
    action("r1", "FinancialReport", "20260731"),
    action("r2", "FinancialReport", "20260130"),
    // The next quarter's release, expected, dates none of these.
    action("r3", "ReportDate", "20261030"),
  ],
};

test("a quarter's statement is that quarter alone, dated by the release of its results", async () => {
  const { longbridge, asked } = fakeLongbridge({
    reports: report("IS", [
      {
        field: "OperatingRevenue",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "109417000000.0000" },
          { period: "Q1 2026", date: "2025-12-27", value: "143756000000.0000" },
          { period: "Q4 2025", date: "2025-09-27", value: "102466000000.0000" },
          // A quarter without revenue is dropped.
          { period: "Q2 2026", date: "2026-03-28", value: "" },
        ],
      },
      {
        field: "GrossMgn",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "50.0000" },
          { period: "Q1 2026", date: "2025-12-27", value: "48.0000" },
        ],
      },
      {
        field: "NetProfit",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "29789000000.0000" },
        ],
      },
      {
        field: "EPS",
        values: [{ period: "Q3 2026", date: "2026-06-27", value: "2.0200" }],
      },
    ]),
    actions: RELEASES,
    statements: {
      list: [inFull("2026-06-27", { oper_inc: "35695000000.0000" })],
    },
  });

  const statements = await longbridge.getStatements(APPLE, "2025-07-01");

  expect(statements).toEqual([
    {
      periodEnd: "2025-09-27",
      // No release came within the 10-K's 90 days, so the deadline stands.
      knownFrom: "2025-12-26",
      revenue: 102_466_000_000,
      grossProfit: null,
      operatingIncome: null,
      netIncome: null,
      eps: null,
      // New York's day, still the one before.
      sharesOn: "2026-08-14",
    },
    {
      periodEnd: "2025-12-27",
      knownFrom: "2026-01-30",
      revenue: 143_756_000_000,
      grossProfit: 69_002_880_000,
      operatingIncome: null,
      netIncome: null,
      eps: null,
      sharesOn: "2026-08-14",
    },
    {
      periodEnd: "2026-06-27",
      knownFrom: "2026-07-31",
      revenue: 109_417_000_000,
      grossProfit: 54_708_500_000,
      operatingIncome: 35_695_000_000,
      unusualCharges: 0,
      netIncome: 29_789_000_000,
      eps: 2.02,
      sharesOn: "2026-08-14",
    },
  ]);

  const reports = asked.find(({ path }) => path.endsWith("financial-reports"));

  expect(reports?.params).toEqual({
    symbol: "AAPL.US",
    kind: "IS",
    report: "qf",
  });
});

const REVENUES = report("IS", [
  {
    field: "OperatingRevenue",
    values: [
      { period: "Q1 2026", date: "2026-03-28", value: "13577000000" },
      { period: "Q2 2026", date: "2026-06-27", value: "16128000000" },
    ],
  },
  {
    // Before what Longbridge holds unusual.
    field: "OperatingIncome",
    values: [{ period: "Q1 2026", date: "2026-03-28", value: "934000000" }],
  },
]);

test("operating income has the charges Longbridge lists apart taken off, gains among them added", async () => {
  const { longbridge, asked } = fakeLongbridge({
    reports: REVENUES,
    actions: RELEASES,
    statements: {
      list: [
        inFull("2026-06-27", {
          oper_inc: "1966000000",
          merger_restructure: "",
          other_unusual: "-7000000",
          // A line of the ones above, already counted in it.
          legal_settle: "-7000000",
        }),
        inFull("2026-03-28", {
          oper_inc: "934000000",
          merger_restructure: "139000000",
          impairment_gw: "3900000000",
          other_unusual: "31000000",
        }),
      ],
    },
  });

  expect(await longbridge.getStatements(APPLE, "2026-01-01")).toMatchObject([
    { operatingIncome: -3_136_000_000, unusualCharges: 4_070_000_000 },
    { operatingIncome: 1_973_000_000, unusualCharges: -7_000_000 },
  ]);
  expect(
    asked.find(({ path }) => path.endsWith("financials/statements"))?.params
  ).toEqual({ symbol: "AAPL.US", kind: "IS", report: "qf" });
});

test("operating income is left empty, and nothing else, where the full statement has none or cannot be read", async () => {
  for (const statements of [
    { list: [inFull("2026-03-28", { non_int_exp: "27200000000" })] },
    new Error("no permission"),
  ]) {
    const { longbridge } = fakeLongbridge({
      reports: REVENUES,
      actions: RELEASES,
      statements,
    });

    const [quarter] = await longbridge.getStatements(APPLE, "2026-01-01");

    expect(quarter.revenue).toBe(13_577_000_000);
    expect(quarter.operatingIncome).toBeNull();
    expect(quarter).not.toHaveProperty("unusualCharges");
  }
});

test("a lender's revenue is before its credit losses and its net income before preferred dividends", async () => {
  const reports = report("IS", [
    {
      field: "OperatingRevenue",
      values: [{ period: "Q2 2026", date: "2026-06-30", value: "900000000" }],
    },
    {
      field: "NetProfit",
      values: [{ period: "Q2 2026", date: "2026-06-30", value: "280000000" }],
    },
  ]);

  const read = async (statements: Answers["statements"]) => {
    const { longbridge } = fakeLongbridge({
      reports,
      actions: RELEASES,
      statements,
    });

    return longbridge.getStatements(APPLE, "2026-01-01");
  };

  expect(
    await read({
      list: [
        inFull("2026-06-30", {
          rev_before_ll: "1000000000",
          ll: "100000000",
          total_rev: "900000000",
          ni: "300000000",
          ni_avail_incl: "280000000",
        }),
      ],
    })
  ).toMatchObject([
    { revenue: 1_000_000_000, operatingIncome: null, netIncome: 300_000_000 },
  ]);

  // Without the statement in full, the report's own figures stand.
  expect(await read(new Error("no permission"))).toMatchObject([
    { revenue: 900_000_000, netIncome: 280_000_000 },
  ]);
});

test("a quarter without a release within 45 days is dated by the 10-Q's deadline", async () => {
  const { longbridge } = fakeLongbridge({
    reports: report("IS", [
      {
        field: "OperatingRevenue",
        values: [
          { period: "Q2 2026", date: "2026-03-28", value: "95000000000" },
        ],
      },
    ]),
    actions: RELEASES,
  });

  // The first release after the quarter, on 2026-07-31, is the next quarter's.
  expect(await longbridge.getStatements(APPLE, "2026-01-01")).toMatchObject([
    { periodEnd: "2026-03-28", knownFrom: "2026-05-12" },
  ]);
});

test("a balance sheet holds what Longbridge gives, its equity what assets leave over liabilities", async () => {
  const { longbridge } = fakeLongbridge({
    reports: report("BS", [
      {
        field: "TotalAssets",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "383266000000.0000" },
        ],
      },
      {
        field: "TotalLiability",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "275746000000.0000" },
          // A sheet without total assets is dropped.
          { period: "Q2 2026", date: "2026-03-28", value: "280000000000.0000" },
        ],
      },
      {
        field: "CashSTInvest",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "62399000000.0000" },
        ],
      },
      {
        field: "TotalReceiv",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "58907000000.0000" },
        ],
      },
      {
        field: "Inventory",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "11092000000.0000" },
        ],
      },
    ]),
  });

  expect(await longbridge.getBalanceSheets(APPLE, "2026-01-01")).toEqual([
    {
      periodEnd: "2026-06-27",
      totalAssets: 383_266_000_000,
      totalLiabilities: 275_746_000_000,
      equity: 107_520_000_000,
      // Longbridge's cash holds short-term investments too.
      cash: null,
      receivables: 58_907_000_000,
      inventories: 11_092_000_000,
      currentAssets: null,
      currentLiabilities: null,
      shortTermBorrowings: null,
      longTermBorrowings: null,
      bondsPayable: null,
    },
  ]);
});

test("a quarter's cash flows count what was paid for assets as a positive amount", async () => {
  const { longbridge, asked } = fakeLongbridge({
    reports: report("CF", [
      {
        field: "NetOperateCashFlow",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "34369000000.0000" },
        ],
      },
      {
        field: "CapEx",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "-2455000000.0000" },
        ],
      },
      {
        field: "NetInvestCashFlow",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "-7757000000.0000" },
        ],
      },
      {
        field: "NetFinanceCashFlow",
        values: [
          { period: "Q3 2026", date: "2026-06-27", value: "-32640000000.0000" },
        ],
      },
    ]),
  });

  expect(await longbridge.getCashFlows(APPLE, "2026-01-01")).toEqual([
    {
      periodEnd: "2026-06-27",
      operating: 34_369_000_000,
      capitalExpenditure: 2_455_000_000,
      investing: -7_757_000_000,
      financing: -32_640_000_000,
    },
  ]);
  expect(asked[0].params.kind).toBe("CF");
});

test("a distribution pays the cash its description names, announced on the first of its days", async () => {
  const { longbridge } = fakeLongbridge({
    dividends: {
      list: [
        {
          id: "640389",
          desc: "每股派息 0.27 USD",
          ex_date: "2026.08.10",
          record_date: "2026.08.10",
          payment_date: "2026.08.13",
        },
        {
          id: "608936",
          desc: "每股派息 0.26 USD",
          ex_date: "2026.02.09",
          record_date: "2026.02.09",
          payment_date: "2026.02.12",
        },
        // Before the day asked from.
        {
          id: "300001",
          desc: "每股派息 0.24 USD",
          ex_date: "2024.02.09",
          record_date: "2024.02.09",
          payment_date: "2024.02.15",
        },
        // Nothing paid in dollars, so no distribution to count.
        {
          id: "300002",
          desc: "供股",
          ex_date: "2026.03.02",
          record_date: "",
          payment_date: "",
        },
      ],
    },
    actions: {
      items: [
        action("640389", "DividendExDate", "20260813"),
        action("640389", "DividendExDate", "20260810"),
        action("640389", "DividendExDate", "20260730"),
        action("r1", "FinancialReport", "20260730"),
      ],
    },
  });

  expect(await longbridge.getDividends(APPLE, "2025-01-01")).toEqual([
    {
      period: "每股派息 0.26 USD",
      announced: null,
      cash: 0.26,
      stock: 0,
      cashExDate: "2026-02-09",
      cashPaidOn: "2026-02-12",
      stockExDate: null,
    },
    {
      period: "每股派息 0.27 USD",
      announced: "2026-07-30",
      cash: 0.27,
      stock: 0,
      cashExDate: "2026-08-10",
      cashPaidOn: "2026-08-13",
      stockExDate: null,
    },
  ]);
});

test("the days a company's coming results are expected come from its corporate actions with the quarter each reports, soonest first", async () => {
  const { longbridge } = fakeLongbridge({
    actions: {
      items: [
        action("e4", "ReportDate", "20270730", "Earnings Call"),
        action(
          "e3",
          "ReportDate",
          "20270428",
          "FY2027 Semi-Annual Earning Release"
        ),
        action("e2", "ReportDate", "20270128", "FY2027 Q1 Earning Release"),
        action("e1", "ReportDate", "20261030", "FY2026 Annual Earning Release"),
        action("e1", "ReportDate", "20261030", "FY2026 Annual Earning Release"),
        // Results already out date no expected release.
        action("r1", "FinancialReport", "20260730"),
      ],
    },
  });

  // A half year's or a year's results are out with its last quarter's.
  expect(await longbridge.getExpectedReleases(APPLE)).toEqual([
    { date: "2026-10-30", quarter: { fiscalYear: 2026, fiscalQuarter: 4 } },
    { date: "2027-01-28", quarter: { fiscalYear: 2027, fiscalQuarter: 1 } },
    { date: "2027-04-28", quarter: { fiscalYear: 2027, fiscalQuarter: 2 } },
    { date: "2027-07-30", quarter: null },
  ]);
});

test("a US listing has no monthly revenue", async () => {
  const { longbridge, asked } = fakeLongbridge({});

  expect(await longbridge.getMonthlyRevenue(APPLE, "2025-01")).toEqual([]);
  expect(asked).toEqual([]);
});

test("a refusal names Longbridge and its reason, and a listing of another market asks nothing", async () => {
  const { longbridge, asked } = fakeLongbridge({
    reports: new Error("invalid symbol"),
  });

  await expect(longbridge.getCashFlows(APPLE, "2026-01-01")).rejects.toThrow(
    "Longbridge refused the statements of AAPL: invalid symbol"
  );

  await expect(
    longbridge.getCashFlows({ market: Market.TW, symbol: "2330" }, "2026-01-01")
  ).rejects.toThrow("Longbridge has no fundamentals for TW");
  expect(asked).toHaveLength(1);
});

test("a row that does not read is dropped, but an answer none of whose rows read fails", async () => {
  const { longbridge } = fakeLongbridge({
    dividends: {
      list: [
        {
          id: "1",
          desc: "每股派息 0.27 USD",
          ex_date: "2026.08.10",
          payment_date: "",
        },
        { id: 2, desc: null },
      ],
    },
    actions: { items: [] },
  });

  expect(await longbridge.getDividends(APPLE, "2026-01-01")).toHaveLength(1);

  const broken = fakeLongbridge({
    dividends: { list: [{ id: 2 }] },
    actions: { items: [] },
  });

  await expect(
    broken.longbridge.getDividends(APPLE, "2026-01-01")
  ).rejects.toThrow("none of the 1 rows of the distributions of AAPL");
});

test("a line none of whose figures read leaves the rest of the statement standing", async () => {
  const quarter = { period: "Q2 2026", date: "2026-06-30" };

  const { longbridge } = fakeLongbridge({
    reports: report("IS", [
      { field: "OperatingRevenue", values: [{ ...quarter, value: "100" }] },
      { field: "NetProfit", values: [{ ...quarter, value: null }] },
    ]),
    actions: { items: [] },
  });

  expect(await longbridge.getStatements(APPLE, "2020-01-01")).toMatchObject([
    { periodEnd: "2026-06-30", revenue: 100, netIncome: null },
  ]);
});

test("a read while signed out fails with the sign-in's reason", async () => {
  const longbridge = createLongbridgeFundamentals({
    api: createLongbridge({
      accessToken: async () => {
        throw new Error(
          "Sign in to Longbridge in Settings for US quotes and fundamentals"
        );
      },
    }),
  });

  await expect(longbridge.getStatements(APPLE, "2026-01-01")).rejects.toThrow(
    "Sign in to Longbridge"
  );
});

test("a split's ratio is read from its description in English, whichever way it goes", async () => {
  const { longbridge, asked } = fakeLongbridge({
    actions: {
      items: [
        action("s3", "StockSplit", "20260612", "1.5-for-1 Stock Split"),
        action(
          "s2",
          "ReverseStockSplit",
          "20250902",
          "1-for-10 Reverse Stock Split"
        ),
        // Longbridge files some reverse splits as splits.
        action("s1", "StockSplit", "20210802", "1-for-8 Stock Split"),
        // Before the day asked from.
        action("s0", "StockSplit", "20140609", "7-for-1 Stock Split"),
        action("d1", "DividendExDate", "20260810", "Cash dividend 0.27 USD"),
      ],
    },
  });

  expect(await longbridge.getSplits(APPLE, "2016-08-14")).toEqual([
    { exDate: "2021-08-02", ratio: 1 / 8 },
    { exDate: "2025-09-02", ratio: 1 / 10 },
    { exDate: "2026-06-12", ratio: 1.5 },
  ]);
  expect(asked[0]?.language).toBe("en");
});

test("a split that names no ratio fails rather than being left out", async () => {
  const { longbridge } = fakeLongbridge({
    actions: { items: [action("s1", "StockSplit", "20260612", "拆股")] },
  });

  await expect(longbridge.getSplits(APPLE, "2016-08-14")).rejects.toThrow(
    "Longbridge gave AAPL's split of 2026-06-12 no ratio: 拆股"
  );
});

/** A quarter's estimates as Longbridge writes them, an empty text for a figure it lacks. */
const consensus = (
  fiscal_year: number,
  fiscal_period: string,
  lines: Record<string, [estimate: string, actual: string, released: boolean]>
) => ({
  fiscal_year,
  fiscal_period,
  period_text: `Q${fiscal_period} ${fiscal_year}`,
  details: Object.entries(lines).map(
    ([key, [estimate, actual, is_released]]) => ({
      key,
      name: key,
      estimate,
      actual,
      is_released,
      comp: "",
    })
  ),
});

test("estimates read by fiscal quarter, oldest first, an actual only once its line is out", async () => {
  const { longbridge } = fakeLongbridge({
    consensus: {
      currency: "USD",
      list: [
        consensus(2027, "1", {
          revenue: ["120.0000", "0.0000", false],
          eps: ["1.2000", "", false],
        }),
        consensus(2026, "4", {
          revenue: ["100.0000", "110.0000", true],
          eps: ["1.0000", "-0.5000", true],
          normalized_eps: ["1.1000", "1.3000", true],
          net_income: ["", "30.0000", true],
        }),
      ],
    },
  });

  const estimates = await longbridge.getEstimates(APPLE);

  expect(estimates?.currency).toBe("USD");
  expect(
    estimates?.quarters.map(({ fiscalYear, fiscalQuarter, released }) => [
      fiscalYear,
      fiscalQuarter,
      released,
    ])
  ).toEqual([
    [2026, 4, true],
    [2027, 1, false],
  ]);
  expect(estimates?.quarters[0].lines).toEqual({
    [EstimatedLine.Revenue]: { estimate: 100, actual: 110 },
    [EstimatedLine.Ebit]: { estimate: null, actual: null },
    [EstimatedLine.NetIncome]: { estimate: null, actual: 30 },
    [EstimatedLine.Eps]: { estimate: 1, actual: -0.5 },
    [EstimatedLine.AdjustedEps]: { estimate: 1.1, actual: 1.3 },
  });
  expect(estimates?.quarters[1].lines[EstimatedLine.Revenue]).toEqual({
    estimate: 120,
    actual: null,
  });
});

const rating = (date: string, strong_buy: number | null) => ({
  date,
  strong_buy,
  buy: 2,
  hold: 3,
  under: 1,
  sell: 0,
});

const target = (date: string, price: string) => ({
  timestamp: periodEnd(date),
  date: "",
  price,
  avg_target: "250.5",
  min_target: "180",
  max_target: "300",
  meet: false,
});

test("ratings and price targets read by their days, asked for in the language whose dates are read", async () => {
  const { asked, longbridge } = fakeLongbridge({
    opinion: {
      evaluate: { list: [rating("11/12/2026", 5), rating("04/12/2026", 4)] },
      target: {
        list: [target("2026-12-07", "200.5"), target("2026-12-14", "")],
      },
    },
  });

  expect(await longbridge.getAnalystOpinion(APPLE)).toEqual({
    ratings: [
      {
        date: "2026-12-04",
        strongBuy: 4,
        buy: 2,
        hold: 3,
        underperform: 1,
        sell: 0,
      },
      {
        date: "2026-12-11",
        strongBuy: 5,
        buy: 2,
        hold: 3,
        underperform: 1,
        sell: 0,
      },
    ],
    // A snapshot without a price is dropped.
    targets: [
      { date: "2026-12-07", price: 200.5, mean: 250.5, low: 180, high: 300 },
    ],
  });
  expect(asked[0]?.language).toBe("zh-HK");
});

test("a listing rated without targets keeps its ratings, and no strong buy counts as none", async () => {
  const { longbridge } = fakeLongbridge({
    opinion: {
      evaluate: { list: [rating("11/12/2026", null)] },
      target: {
        list: [
          {
            ...target("2026-12-14", "200.5"),
            avg_target: "",
            min_target: "",
            max_target: "",
          },
        ],
      },
    },
  });

  expect(await longbridge.getAnalystOpinion(APPLE)).toMatchObject({
    ratings: [{ date: "2026-12-11", strongBuy: 0, buy: 2 }],
    targets: [],
  });
});

test("a listing nobody covers has no estimates and no ratings", async () => {
  const { longbridge } = fakeLongbridge({
    consensus: { currency: "", list: [] },
    opinion: { evaluate: null, target: {} },
  });

  expect(await longbridge.getEstimates(APPLE)).toBeNull();
  expect(await longbridge.getAnalystOpinion(APPLE)).toBeNull();
});

test("ratings whose days are written another way fail rather than read as none", async () => {
  const { longbridge } = fakeLongbridge({
    opinion: { evaluate: { list: [rating("2026-12-11", 5)] }, target: {} },
  });

  await expect(longbridge.getAnalystOpinion(APPLE)).rejects.toThrow(
    "none of the 1 rows"
  );
});

const overview = (company_name: string) => ({
  name: "範例水果",
  company_name,
  founded: "1976",
  employees: "164000",
  address: "1 Example Way",
  website: "www.example.com",
  profile: company_name && "設計手機。",
});

test("reads what a company says of itself and who runs it, as of the day it is read", async () => {
  const { asked, longbridge } = fakeLongbridge({
    overview: overview("Example Fruit Inc."),
    officers: {
      professional_list: [
        {
          symbol: "AAPL.US",
          professionals: [
            { id: "1", name: "Jo Doe", title: "CEO", biography: "Long." },
          ],
        },
      ],
    },
  });

  expect(await longbridge.getProfile(APPLE)).toEqual({
    name: "Example Fruit Inc.",
    description: "設計手機。",
    founded: "1976",
    listedOn: null,
    employees: 164_000,
    address: "1 Example Way",
    website: "https://www.example.com/",
    officers: [{ name: "Jo Doe", title: "CEO" }],
    asOf: "2026-08-14",
  });
  expect(
    asked.find(({ path }) => path.endsWith("company-professionals"))?.params
  ).toEqual({ symbols: "AAPL.US" });
});

test("a fund, whose overview names no company, has no profile, revenue mix or industry", async () => {
  const { longbridge } = fakeLongbridge({
    overview: overview(""),
    officers: { professional_list: [{ professionals: [] }] },
    segments: {
      total: "",
      currency: "",
      fp_end: "",
      rpt_date: "",
      business: [],
      regionals: [],
    },
    segmentHistory: { historical: [] },
    industry: { industry_name: "", items: [] },
  });

  expect(await longbridge.getProfile(APPLE)).toBeNull();
  expect(await longbridge.getRevenueMix(APPLE)).toBeNull();
  expect(await longbridge.getIndustry(APPLE)).toBeNull();
});

test("reads the newest quarter's revenue by segment and region, and its segments over eight quarters", async () => {
  const segment = (
    name: string,
    value: string,
    percent: string,
    yoy: string
  ) => ({ id: name, name, value, percent, yoy });

  const { asked, longbridge } = fakeLongbridge({
    segments: {
      total: "95",
      currency: "USD",
      fp_end: "2026.06.30",
      rpt_date: "2026.08.02",
      business: [
        segment("手機", "100", "100", "25.5"),
        // What is taken off between segments, which grew.
        segment("沖銷", "-5", "", "-6.1"),
      ],
      regionals: [segment("美國", "95", "100", "")],
    },
    segmentHistory: {
      historical: Array.from({ length: 10 }, (_, index) => ({
        fp_end: `${2017 + index}.06.30`,
        business: [segment("手機", String(index), "100", "")],
      })),
    },
  });

  const mix = await longbridge.getRevenueMix(APPLE);

  expect(mix).toMatchObject({
    currency: "USD",
    periodEnd: "2026-06-30",
    reportedOn: "2026-08-02",
    revenue: 95,
    segments: [
      { name: "手機", revenue: 100, share: 1, onYear: 0.255 },
      { name: "沖銷", revenue: -5, share: null, onYear: null },
    ],
    regions: [{ name: "美國", revenue: 95, share: 1, onYear: null }],
  });
  expect(mix?.quarters).toHaveLength(8);
  expect(mix?.quarters.at(-1)).toEqual({
    periodEnd: "2026-06-30",
    parts: [{ name: "手機", revenue: 9, share: 1 }],
  });
  expect(asked.map(({ params }) => params)).toContainEqual({
    symbol: "AAPL.US",
    report: "qf",
  });
});

test("a part without a share or a change still reads, and one that does not read leaves its quarter's others", async () => {
  const phones = { name: "手機", value: "100" };

  const { longbridge } = fakeLongbridge({
    segments: {
      total: "100",
      currency: "USD",
      fp_end: "2026.06.30",
      rpt_date: "2026.08.02",
      business: [phones],
      regionals: [],
    },
    segmentHistory: {
      historical: [
        { fp_end: "2025.12.31", business: [{ name: "手機", value: "" }] },
        {
          fp_end: "2026.03.31",
          business: [phones, { name: "平板", value: "" }],
        },
        { fp_end: "2026.06.30", business: [phones] },
      ],
    },
  });

  const parts = [{ name: "手機", revenue: 100, share: null }];

  expect(await longbridge.getRevenueMix(APPLE)).toMatchObject({
    segments: [{ name: "手機", revenue: 100, share: null, onYear: null }],
    quarters: [
      { periodEnd: "2026-03-31", parts },
      { periodEnd: "2026-06-30", parts },
    ],
  });
});

test("an industry's companies carry what their shares tell, one of several classes counts once, and one Longbridge no longer lists is left out", async () => {
  const listed = {
    "AAPL.US": { shares: 100, eps: "2.5", bps: "10", dividend: "0.5" },
    "LOSS.US": { shares: 10, eps: "-1", bps: "-3", dividend: "0" },
    // The same company counted in a class worth 1.5 of the other's, a share's figures rounded.
    "AAPL.B.US": {
      shares: 150,
      eps: "1.666667",
      bps: "6.666667",
      dividend: "",
    },
    // Earns the same, on other books.
    "TWIN.US": { shares: 100, eps: "2.5", bps: "11", dividend: "" },
  };

  const { longbridge } = fakeLongbridge({
    industry: {
      industry_name: "硬件",
      items: [
        { symbol: "AAPL.B.US", name: "範例水果-B" },
        { symbol: "AAPL.US", name: "範例水果" },
        { symbol: "LOSS.US", name: "範例虧損" },
        { symbol: "TWIN.US", name: "範例雙胞" },
        { symbol: "GONE.US", name: "範例下市" },
      ],
    },
    // Longbridge refuses a request whole over one symbol it does not list.
    quoteServer(symbols) {
      if (symbols.includes("GONE.US")) {
        throw new LongbridgeError("invalid symbol", INVALID_SYMBOL);
      }

      return staticInfos(
        Object.fromEntries(
          Object.entries(listed).filter(([symbol]) => symbols.includes(symbol))
        )
      );
    },
  });

  expect(await longbridge.getIndustry(APPLE)).toEqual({
    name: "硬件",
    sessionsListed: false,
    revenueMonth: null,
    members: [
      {
        symbol: "AAPL",
        name: "範例水果",
        shares: 100,
        session: null,
        dividends: 0.5,
        figures: {
          [RankedFigure.NetIncome]: 250,
          [RankedFigure.ReturnOnEquity]: 0.25,
        },
      },
      {
        symbol: "LOSS",
        name: "範例虧損",
        shares: 10,
        session: null,
        dividends: null,
        figures: {
          [RankedFigure.NetIncome]: -10,
          // A return on a deficit would read as a gain.
          [RankedFigure.ReturnOnEquity]: null,
        },
      },
      {
        symbol: "TWIN",
        name: "範例雙胞",
        shares: 100,
        session: null,
        dividends: null,
        figures: {
          [RankedFigure.NetIncome]: 250,
          [RankedFigure.ReturnOnEquity]: 2.5 / 11,
        },
      },
    ],
  });
});
