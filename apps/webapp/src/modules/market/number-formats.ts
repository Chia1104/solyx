import { memoize } from "es-toolkit";

/**
 * Number formats for prices, their changes and volumes, built once per locale since the chart
 * legend formats on every crosshair move.
 */
export const numberFormats = memoize((locale: string) => ({
  /** Up to four decimals, for the 0.0001 tick of US prices under $1. */
  price: new Intl.NumberFormat(locale, { maximumFractionDigits: 4 }),
  percentChange: new Intl.NumberFormat(locale, {
    style: "percent",
    signDisplay: "exceptZero",
    maximumFractionDigits: 2,
  }),
  indicator: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
  /** A number a strategy takes, to the millionth a grid's steps are rounded to. */
  param: new Intl.NumberFormat(locale, { maximumFractionDigits: 6 }),
  /** An indicator read either side of zero, such as a rotation's coordinates. */
  signedIndicator: new Intl.NumberFormat(locale, {
    signDisplay: "exceptZero",
    maximumFractionDigits: 2,
  }),
  /** A rate in percent to the thousandth of a point, such as a central bank's, set in eighths, or a yield. */
  rate: new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 3,
  }),
  /** A share of a whole, such as a likelihood. */
  percent: new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  }),
  volume: new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 2,
  }),
  /** A count of lots or shares to the last one. */
  volumeCount: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
  /** A large sum, such as what the whole market traded. */
  compactAmount: new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: 2,
  }),
  signedCompactAmount: new Intl.NumberFormat(locale, {
    notation: "compact",
    signDisplay: "exceptZero",
    maximumFractionDigits: 2,
  }),
  /** A large sum in US dollars, such as a month's exports. */
  compactUsd: new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }),
  /** A share of a whole to the hundredth of a percent, such as a holding. */
  fineShare: new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 2,
  }),
  /** A sum of money, such as what an order spends. */
  amount: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
  /** A sum converted at an exchange rate, whose fractions it does not hold. */
  wholeAmount: new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
  /** A signed sum of money, such as a holding's gain. */
  signedAmount: new Intl.NumberFormat(locale, {
    signDisplay: "exceptZero",
    maximumFractionDigits: 2,
  }),
  /** A quote's figures keep at least two decimals. */
  quotePrice: new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }),
  quoteChange: new Intl.NumberFormat(locale, {
    signDisplay: "exceptZero",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }),
  quotePercentChange: new Intl.NumberFormat(locale, {
    style: "percent",
    signDisplay: "exceptZero",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }),
}));
