import { defineTool } from "@chia1104/motoko-core";
import type { ToolDefinition } from "@chia1104/motoko-core";
import * as z from "zod";

import {
  ESTIMATED_MARKETS,
  EstimatedLine,
  aYearBefore,
  analystsIn,
  expectedOn,
  nextEstimates,
  quartersAhead,
  surprise,
} from "@solyx/core/estimates";
import type {
  AnalystOpinion,
  Estimates,
  ExpectedRelease,
  LineEstimate,
  PriceTargets,
  QuarterEstimates,
  RatingCounts,
} from "@solyx/core/estimates";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { exchangeDate, symbolLabel, symbolRefSchema } from "@solyx/core/market";
import { errorMessage } from "@solyx/utils/error";

import { ToolTier } from "./approval.ts";
import { figure, percentChange } from "./figures.ts";
import { AgentToolName } from "./wire.ts";

export interface EstimateToolsOptions {
  fundamentals: Pick<
    Fundamentals,
    "source" | "estimates" | "analystOpinion" | "expectedReleases"
  >;
  now?: () => Date;
}

const LINE_TEXT: Record<EstimatedLine, string> = {
  [EstimatedLine.Revenue]: "revenue",
  [EstimatedLine.Ebit]: "EBIT",
  [EstimatedLine.NetIncome]: "net income",
  [EstimatedLine.Eps]: "EPS as reported",
  [EstimatedLine.AdjustedEps]: "EPS adjusted",
};

const LINES = Object.values(EstimatedLine);

/** EPS is an amount a share, and the rest are read in millions, with the decimals a small company's come down to. */
const amountText = (line: EstimatedLine, value: number | null) =>
  line === EstimatedLine.Eps || line === EstimatedLine.AdjustedEps
    ? figure(value, 4)
    : figure(value === null ? null : value / 1e6);

const quarterText = ({ fiscalYear, fiscalQuarter }: QuarterEstimates) =>
  `FY${fiscalYear} Q${fiscalQuarter}`;

function estimatesText(
  { currency, quarters }: Estimates,
  releases: readonly ExpectedRelease[]
): string[] {
  const next = nextEstimates(quarters);
  const day = next && expectedOn(next.quarter, releases);
  const ahead = quartersAhead(quarters);
  const past = quarters.slice(0, quarters.length - ahead.length);

  const lineText = (
    line: EstimatedLine,
    { estimate, actual }: LineEstimate
  ) => [
    amountText(line, estimate),
    amountText(line, actual),
    percentChange(surprise({ estimate, actual }), 1),
  ];

  return [
    `The analysts' consensus of its results, in ${currency} millions and ${currency} a share, by the company's fiscal quarters:`,
    ...(next
      ? [
          `Next out, ${quarterText(next.quarter)}${day === null ? ", its day not known" : `, expected around ${day}`}: ${LINES.map(
            (line) =>
              `${LINE_TEXT[line]} ${amountText(line, next.quarter.lines[line].estimate)} (${percentChange(next.onYear[line], 1)} on the year)`
          ).join("; ")}.`,
        ]
      : ["No quarter still to come is estimated."]),
    ...ahead
      .slice(1)
      .map(
        (quarter) =>
          `After that, ${quarterText(quarter)}: ${LINES.map((line) => `${LINE_TEXT[line]} ${amountText(line, quarter.lines[line].estimate)}`).join("; ")}.`
      ),
    ...(past.length === 0
      ? []
      : [
          "Quarters past, oldest first, each line's estimate, what came out, n/a where the source lacks it, and how far that was from the estimate:",
          [
            "quarter",
            ...LINES.flatMap((line) => [
              `${LINE_TEXT[line]} estimate`,
              "actual",
              "surprise",
            ]),
          ].join(","),
          ...past.map((quarter) =>
            [
              quarterText(quarter),
              ...LINES.flatMap((line) => lineText(line, quarter.lines[line])),
            ].join(",")
          ),
        ]),
  ];
}

const countsText = (counts: RatingCounts) =>
  `${counts.date}, ${analystsIn(counts)} analysts rating it: strong buy ${counts.strongBuy}, buy ${counts.buy}, hold ${counts.hold}, underperform ${counts.underperform}, sell ${counts.sell}`;

const targetsText = ({ date, price, mean, low, high }: PriceTargets) =>
  `${date}: mean ${figure(mean)} (${percentChange(mean / price - 1, 1)} from the ${figure(price)} it traded at), low ${figure(low)}, high ${figure(high)}`;

/** The newest snapshot and the one a year before it, as `text` writes each. */
function snapshotsText<Snapshot extends { date: string }>(
  name: string,
  snapshots: readonly Snapshot[],
  text: (snapshot: Snapshot) => string
): string[] {
  const newest = snapshots.at(-1);
  const before = aYearBefore(snapshots);

  if (!newest) return [`${name}: none.`];

  return [
    `${name}, ${text(newest)}.`,
    ...(before ? [`  A year before, ${text(before)}.`] : []),
  ];
}

const opinionText = ({ ratings, targets }: AnalystOpinion): string[] => [
  ...snapshotsText("Ratings", ratings, countsText),
  ...snapshotsText("Price targets", targets, targetsText),
];

/** What analysts expect of a listing, which reads apart from its filings since it is nobody's record of the company. */
export function createEstimateTools({
  fundamentals,
  now = () => new Date(),
}: EstimateToolsOptions): ToolDefinition[] {
  return [
    defineTool({
      name: AgentToolName.GetEstimates,
      tier: ToolTier.Read,
      replay: "safe",
      description: `What analysts expect of a US listing, from the user's Longbridge sign-in, which credits its ratings and targets to S&P Global: the consensus estimate of revenue, EBIT, net income and EPS for the next quarters, with the day the next results are expected and how far each estimate stands from the same quarter a year before; how the last quarters came out against theirs; how many analysts rate it each way; and the mean, lowest and highest price target beside its price, each now and a year before. These are opinions, not the company's figures or guidance: say so and give their date when you cite one. Quarters are the company's fiscal ones, so FY2027 Q4 may end in January 2027, and get_fundamentals names a quarter by its last day. EPS as reported counts one-off items and EPS adjusted leaves them out, so set each only against its own estimate, never one against the other. EBIT and the actuals follow the estimates' own standard and can differ from get_fundamentals, which has what was filed. The answer does not say how many analysts stand behind an estimate or how it has been revised. No source has estimates of Taiwan listings, which says nothing of how they are seen, and a fund has none.`,
      parameters: z.object({ symbol: symbolRefSchema }),
      async execute({ symbol }) {
        const listing = symbolLabel(symbol);

        if (!ESTIMATED_MARKETS.has(symbol.market)) {
          return {
            text: `No source has analysts' estimates of ${symbol.market} listings, so ${listing} has none to read. That says nothing of what analysts think of it.`,
          };
        }

        const today = exchangeDate(symbol.market, now());

        const [estimates, opinion, releases] = await Promise.allSettled([
          fundamentals.estimates(symbol),
          fundamentals.analystOpinion(symbol),
          fundamentals.expectedReleases(symbol),
        ]);

        if (estimates.status === "rejected" && opinion.status === "rejected") {
          throw new Error(
            `${listing}'s estimates could not be read: ${errorMessage(estimates.reason)}`
          );
        }

        const lines = [
          ...(estimates.status === "rejected"
            ? [
                `The estimates of its results could not be read: ${errorMessage(estimates.reason)}`,
              ]
            : estimates.value
              ? estimatesText(
                  estimates.value,
                  releases.status === "fulfilled" ? releases.value : []
                )
              : ["No analyst's estimate of its results is on file."]),
          ...(opinion.status === "rejected"
            ? [
                `The ratings and price targets could not be read: ${errorMessage(opinion.reason)}`,
              ]
            : opinion.value
              ? opinionText(opinion.value)
              : ["No analyst's rating or price target is on file."]),
        ];

        return {
          text: [
            `${listing}, what analysts expect, from ${fundamentals.source(symbol.market)}, as_of ${today}`,
            ...lines,
          ].join("\n"),
        };
      },
    }),
  ];
}
