import { keyBy } from "es-toolkit";

import { RankedFigure } from "@solyx/core/company";
import type {
  IndustryMember,
  IndustryMembers,
  MemberSession,
} from "@solyx/core/company";
import type {
  Company,
  CompanyMonth,
  ExchangeMultiples,
  Listed,
  ListingName,
} from "@solyx/core/fundamentals";
import { TW_DEPOSITARY_RECEIPTS } from "@solyx/core/sectors";

/** The lists of Taiwan's exchanges an industry is put together from, each its whole market's. */
export interface ExchangeLists {
  companies: readonly Listed<Company>[];
  names: readonly Listed<ListingName>[];
  closes: readonly Listed<MemberSession>[];
  multiples: readonly Listed<ExchangeMultiples>[];
  months: readonly Listed<CompanyMonth>[];
}

/**
 * The industry the exchanges class `symbol` in, with each of its companies as their lists have it;
 * `null` for a listing they class in none, or as a depositary receipt, which says nothing of what
 * its issuer does. Its companies' revenue is all of `symbol`'s newest
 * month, since the list fills up company by company until the month's deadline.
 */
export function twIndustry(
  symbol: string,
  { companies, names, closes, multiples, months }: ExchangeLists
): IndustryMembers | null {
  const own = companies.find((company) => company.symbol === symbol);

  if (!own || own.industry.code === TW_DEPOSITARY_RECEIPTS) return null;

  const code = (row: { symbol: string }) => row.symbol;
  const nameOf = keyBy(names, code);
  const closeOf = keyBy(closes, code);
  const multiplesOf = keyBy(multiples, code);
  const monthOf = keyBy(months, code);
  const revenueMonth = monthOf[symbol]?.month ?? null;

  const members = companies
    .filter(({ industry }) => industry.code === own.industry.code)
    .map((company): IndustryMember => {
      const close = closeOf[company.symbol];
      const month = monthOf[company.symbol];
      const sold = month?.month === revenueMonth ? month : undefined;
      const paid = multiplesOf[company.symbol]?.dividendYield ?? 0;

      return {
        symbol: company.symbol,
        name: nameOf[company.symbol]?.name ?? company.symbol,
        shares: company.shares,
        session: close
          ? { date: close.date, close: close.close, change: close.change }
          : null,
        dividends: null,
        figures: {
          [RankedFigure.MonthlyRevenue]: sold?.revenue ?? null,
          [RankedFigure.RevenueGrowth]:
            sold?.yearBefore && sold.yearBefore > 0
              ? sold.revenue / sold.yearBefore - 1
              : null,
          // The exchanges write a company that paid none as a yield of zero.
          [RankedFigure.DividendYield]: paid > 0 ? paid / 100 : null,
        },
      };
    });

  return {
    name: own.industry.name,
    members,
    sessionsListed: true,
    revenueMonth,
  };
}
