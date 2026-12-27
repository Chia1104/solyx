---
type: decision
title: Charts and indicators read adjusted prices by default, EPS is compared on one share count
status: active
author: agent
confidence: high
created: 2026-12-27
updated: 2026-12-27
verified_commit: b2c2902c
code_refs:
  - packages/core/src/candles.ts#carriedCandles
  - packages/core/src/fundamentals.ts#shareChanges
  - packages/core/src/fundamentals.ts#sharesGrown
  - apps/webapp/src/modules/market/use-shown-candles.ts#useShownCandles
tags:
  - charts
  - fundamentals
  - agent-tools
approved_at: 2026-12-27
approved_by: auto-approve
---

# Charts and indicators read adjusted prices by default, EPS is compared on one share count

**Context.** On 2026-12-27 an agent run on TW 6669 showed MA120 73% too high and EPS -50% on the year after a stock dividend (2.983 shares for one, ex 2026-09-02). Until then the docs said charts show prices as traded.

**Decision.** The user chose: the chart shows adjusted prices by default, with a switch (還原) back to prices as traded. Prices are carried to the newest bar's terms, not the first one's as in backtests, so today's price, orders, average cost and prices picked off the chart stay as they are. The agent's `get_indicators` reads the same prices, so its numbers and the chart's agree. `get_candles` stays as traded and names what split or went ex.

**EPS.** Each earlier quarter is carried over what changed the number of shares since (`shareChanges`: stock dividends, splits, changes of par value, capital reductions), by the ex-date against the day whose shares its EPS counts: `knownFrom`, or another day where net income over EPS shows which side the filing fell on, since FinMind gives only the filing deadline. Checked: 6669's 2025 Q3 comes to 27.80, the figure the company restated.

**Not obvious from the code**

- Longbridge restates a US listing's whole EPS history after a split, before any newer results, so a quarter's `sharesOn` is the day it was read. Its distributions stay as paid.
- FinMind gives a stock dividend's amount at the company's own par value, not at NT$10 (checked on 5314 at 0.5 and 8932 at 2.5 against their ex-rights reference prices).
- A Taiwan company counts a capital reduction in its results up to two months before the reduced shares trade (2349 in 2020, 5314 in 2022). A cash reduction's own quarter is filed on an average of both counts.
- FinMind's free plan refuses `TaiwanStockCapitalReductionReferencePrice` for the whole market and serves it per listing. Its reasons come in Chinese or English.
- A search engine's date can be when it last crawled a page: a story of 2026-08-04 was stored as 2026-12-25. Firecrawl's scrape metadata carries the page's own `jsonLd` `datePublished`.

**State.** #487 to #491 merged on 2026-12-27; US splits #494 (CHI-219), quarters matched by nearest last day #495 (CHI-231), Taiwan par value #496 (CHI-234) merged the same day and carried to alpha. Capital reductions #501 (CHI-241) and the calendar's quarter names #500 (CHI-240) followed the same way (8f3517d3).

Related: [[solyx-trend-layers]], [[solyx-backtest-panel]], [[solyx-research-forecast-design]], [[solyx-news-freshness]]
