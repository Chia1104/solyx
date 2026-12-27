import { defineTool } from "@chia1104/motoko-core";
import type { ToolDefinition } from "@chia1104/motoko-core";
import * as z from "zod";

import { REVENUE_MIX_MARKETS, RankedFigure } from "@solyx/core/company";
import type {
  CompanyProfile,
  IndustryRank,
  IndustryStanding,
  RevenueMix,
  RevenuePart,
} from "@solyx/core/company";
import type { Fundamentals } from "@solyx/core/fundamentals";
import { currencyOf, symbolLabel, symbolRefSchema } from "@solyx/core/market";
import type { Market, SymbolRef } from "@solyx/core/market";
import { errorMessage } from "@solyx/utils/error";

import { ToolTier } from "./approval.ts";
import { figure, percent, percentChange } from "./figures.ts";
import { AgentToolName } from "./wire.ts";

export interface CompanyToolsOptions {
  fundamentals: Pick<Fundamentals, "profile" | "revenueMix">;
  /** The listing's place in its industry, as its page shows it; `null` for one classed in none. */
  industry: (symbol: SymbolRef) => Promise<IndustryStanding | null>;
}

const FIGURE_TEXT: Record<RankedFigure, string> = {
  [RankedFigure.MarketValue]: "market value",
  [RankedFigure.NetIncome]: "net income over the last four quarters",
  [RankedFigure.MonthlyRevenue]: "the month's revenue",
  [RankedFigure.RevenueGrowth]: "that revenue's change on the year",
  [RankedFigure.ReturnOnEquity]:
    "net income over the last four quarters on the newest book value",
  [RankedFigure.DividendYield]: "dividend yield",
};

/** Amounts read in millions, with the decimals a small company's come down to. */
const amountText = (amount: number) => figure(amount / 1e6);

function profileText({
  name,
  description,
  founded,
  listedOn,
  employees,
  address,
  website,
  officers,
  asOf,
}: CompanyProfile): string[] {
  const facts = [
    founded && `founded ${founded}`,
    listedOn && `listed ${listedOn}`,
    employees !== null && `${employees} employees`,
    address,
    website,
  ].filter(Boolean);

  return [
    `Profile, as_of ${asOf}: ${[name, ...facts].join("; ")}.`,
    description === null
      ? "The source has no description of its business."
      : `Its business, in the source's words: ${description}`,
    ...(officers.length === 0
      ? []
      : [
          `Run by: ${officers.map((officer) => `${officer.name} (${officer.title})`).join("; ")}.`,
        ]),
  ];
}

const partText = ({ name, revenue, share, onYear }: RevenuePart) =>
  `${name}: ${amountText(revenue)}, ${percent(share)} of the whole, ${percentChange(onYear, 1)} on the year`;

function mixText({
  currency,
  periodEnd,
  reportedOn,
  revenue,
  segments,
  regions,
  quarters,
}: RevenueMix): string[] {
  return [
    `Revenue mix of the quarter to ${periodEnd}${reportedOn === null ? "" : `, reported ${reportedOn}`}, in ${currency} millions, ${amountText(revenue)} in all:`,
    ...segments.map((part) => `  ${partText(part)}`),
    ...(regions.length === 0
      ? ["No split by region is on file."]
      : ["By region:", ...regions.map((part) => `  ${partText(part)}`)]),
    "Its segments quarter by quarter, oldest first:",
    ...quarters.map(
      ({ periodEnd: ended, parts }) =>
        `  ${ended}: ${parts.map(({ name, revenue: sold }) => `${name} ${amountText(sold)}`).join("; ")}`
    ),
  ];
}

function rankText(
  { figure: ranked, value, place, of }: IndustryRank,
  market: Market
): string {
  const name = FIGURE_TEXT[ranked];

  if (value === null || place === null) {
    return `  ${name}: none to rank, of the ${of} that have one`;
  }

  switch (ranked) {
    case RankedFigure.MarketValue:
    case RankedFigure.NetIncome:
    case RankedFigure.MonthlyRevenue:
      return `  ${name}: ${amountText(value)} ${currencyOf(market)} millions, ${place} of ${of}`;
    case RankedFigure.RevenueGrowth:
      return `  ${name}: ${percentChange(value, 1)}, ${place} of ${of}`;
    case RankedFigure.ReturnOnEquity:
    case RankedFigure.DividendYield:
      return `  ${name}: ${percent(value, 2)}, ${place} of ${of}`;
  }
}

function industryText(
  {
    industry,
    companies,
    ranks,
    revenueMonth,
    session,
    peers,
  }: IndustryStanding,
  market: Market
): string[] {
  return [
    `Industry: ${industry}, ${companies} companies. Its place there, 1 the largest, among those that have each figure${revenueMonth === null ? "" : `, revenue of ${revenueMonth}`}:`,
    ...ranks.map((rank) => rankText(rank, market)),
    ...(session
      ? [
          `The industry on ${session.date}: ${percentChange(session.percent)} by market value; ${session.up} up, ${session.down} down, ${session.flat} unchanged.`,
        ]
      : ["No session of the industry could be read."]),
    ...(peers.length === 0
      ? []
      : [
          `Its largest companies by market value, in ${currencyOf(market)} millions, with that session's move, n/a for one that did not trade in it or went ex, and the listing itself:`,
          ...peers.map(
            (peer) =>
              `  ${peer.place}. ${peer.symbol} ${peer.name}: ${amountText(peer.marketValue)}, ${percentChange(peer.percent)}`
          ),
        ]),
  ];
}

/** What a company is and where it stands, as its page's company view shows it. */
export function createCompanyTools({
  fundamentals,
  industry,
}: CompanyToolsOptions): ToolDefinition[] {
  return [
    defineTool({
      name: AgentToolName.GetCompany,
      tier: ToolTier.Read,
      replay: "safe",
      description: `What a listed company is, each part with the day it is of: its registered name, when it was founded and listed, and who runs it; for a US listing, also what it does and what its newest quarter's revenue came from, by the segments it reports and by region, with each segment over the last eight quarters; and its industry: its place there by market value and other figures, the largest companies in it, and how the industry moved over its newest session. Taiwan's come from the exchanges' open data, as of their last closes, with the revenue of the newest month filed, which has no description of the business and no revenue mix: find those on the company's own pages or in its annual report when you have web_search, and say where they came from. A US listing's come from the user's Longbridge sign-in, whose industry counts only the companies analysts rate, one with several classes of shares once, so a place there is among those alone. A company's segments are its own, so set them beside another's with care, and some companies report by region rather than by business. A description is the source's wording, not an assessment. get_fundamentals has the filed statements and, for Taiwan, the multiples against the industry's medians. A fund is no company and has none of this.`,
      parameters: z.object({ symbol: symbolRefSchema }),
      async execute({ symbol }) {
        const listing = symbolLabel(symbol);
        const mixed = REVENUE_MIX_MARKETS.has(symbol.market);

        const [profile, mix, standing] = await Promise.allSettled([
          fundamentals.profile(symbol),
          mixed ? fundamentals.revenueMix(symbol) : null,
          industry(symbol),
        ]);

        if (profile.status === "rejected" && standing.status === "rejected") {
          throw new Error(
            `${listing}'s company data could not be read: ${errorMessage(profile.reason)}`
          );
        }

        if (
          profile.status === "fulfilled" &&
          profile.value === null &&
          standing.status === "fulfilled" &&
          standing.value === null
        ) {
          return {
            text: `No company is on file under ${listing}, so it has no profile, revenue mix or industry here. A fund is none, and a Taiwan company's preferred shares are on file under its common shares' code alone.`,
          };
        }

        const read = <Part>(
          name: string,
          settled: PromiseSettledResult<Part | null>,
          text: (part: Part) => string[],
          none: string
        ) => {
          if (settled.status === "rejected") {
            return [
              `${name} could not be read: ${errorMessage(settled.reason)}`,
            ];
          }

          return settled.value === null ? [none] : text(settled.value);
        };

        return {
          text: [
            `${listing}, the company`,
            ...read(
              "Its profile",
              profile,
              profileText,
              "No profile of it is on file."
            ),
            ...read(
              "Its revenue mix",
              mix,
              mixText,
              mixed
                ? "The company breaks its revenue into no parts on file."
                : `No source here has the revenue mix of ${symbol.market} companies.`
            ),
            ...read(
              "Its industry",
              standing,
              (each) => industryText(each, symbol.market),
              "It is classed in no industry."
            ),
          ].join("\n"),
        };
      },
    }),
  ];
}
