import { candleDate, isIntraday } from "@solyx/core/candles";
import type { Candle } from "@solyx/core/candles";
import { exchangeDate } from "@solyx/core/market";
import type {
  CandleRequest,
  MarketDataProvider,
} from "@solyx/core/market-data";
import type { CandleCoverage, CandleStore } from "@solyx/db/cache";
import { shiftDate } from "@solyx/utils/date";

export interface CandleCacheOptions {
  /** @default () => new Date() */
  now?: () => Date;
}

/**
 * The dates a series covering `covered` lacks of those asked for. Gaps are filled at both ends, so
 * each series covers one contiguous span. A provider of the latest bars alone is asked for the
 * newest stored session again, whose absence from its answer tells that it no longer reaches it.
 */
function missingRanges(
  covered: CandleCoverage | undefined,
  { from, to }: CandleCoverage,
  latestOnly = false
): [string, string][] {
  if (!covered) return [[from, to]];

  const ranges: [string, string][] = [];

  if (from < covered.from) ranges.push([from, shiftDate(covered.from, -1)]);

  if (covered.to < to) {
    ranges.push([latestOnly ? covered.to : shiftDate(covered.to, 1), to]);
  }

  return ranges;
}

/** Whether `dates` go on past `end` without holding it. */
const skipsPast = (dates: readonly string[], end: string) =>
  dates.some((date) => date > end) && !dates.includes(end);

/**
 * Serves bars from the cache and asks the provider only for what it lacks. Only closed
 * sessions are stored, since today's bars change until the close. Coverage ends at the
 * newest stored bar, so trailing holidays and sessions the provider has not published yet
 * are asked for again. Intraday series keep the requested window, or the furthest back a
 * request reached since this cache was made, so history a chart scrolled back to is not asked
 * for again while the app runs.
 */
export function withCandleCache(
  provider: MarketDataProvider,
  store: CandleStore,
  options: CandleCacheOptions = {}
): MarketDataProvider {
  const now = options.now ?? (() => new Date());
  const reached = new Map<string, string>();

  async function getCandles({
    symbol,
    interval,
    from,
    to,
  }: CandleRequest): Promise<Candle[]> {
    const key = {
      source: provider.id,
      market: symbol.market,
      symbol: symbol.symbol,
      interval,
    };

    const series = `${symbol.market}:${symbol.symbol}:${interval}`;
    const today = exchangeDate(symbol.market, now());
    let covered = store.coverage(key);

    // Filling a gap after long disuse could mean months of minute bars, so a request that
    // starts past the covered span starts the series over.
    if (covered && from > shiftDate(covered.to, 1)) {
      store.remove(key);
      reached.delete(series);
      covered = undefined;
    }

    const ranges = missingRanges(covered, { from, to }, provider.latestOnly);

    const fetched = await Promise.all(
      ranges.map(([rangeFrom, rangeTo]) =>
        provider.getCandles({ symbol, interval, from: rangeFrom, to: rangeTo })
      )
    );

    const dated = fetched.flat().map((candle) => ({
      candle,
      date: candleDate(symbol.market, candle.time),
    }));

    // Bars that no longer reach back to the stored ones would leave a hole, so they start the
    // series over too.
    if (
      provider.latestOnly &&
      covered &&
      skipsPast(
        dated.map(({ date }) => date),
        covered.to
      )
    ) {
      store.remove(key);
      covered = undefined;
    }

    const closed = dated.filter(({ date }) => date < today);
    const newest = closed.at(-1)?.date ?? covered?.to;

    if (ranges.length > 0 && newest !== undefined) {
      store.store(key, closed, { from, to: newest });
    }

    const stored = store.read(key, from, to);
    const lastTime = stored.at(-1)?.time ?? -Infinity;

    if (isIntraday(interval)) {
      const furthest = reached.get(series);
      const keep = furthest !== undefined && furthest < from ? furthest : from;

      reached.set(series, keep);
      store.trim(key, keep);
    }

    return [
      ...stored,
      ...dated
        .filter(({ date, candle }) => date >= today && candle.time > lastTime)
        .map(({ candle }) => candle),
    ];
  }

  return { ...provider, getCandles };
}
