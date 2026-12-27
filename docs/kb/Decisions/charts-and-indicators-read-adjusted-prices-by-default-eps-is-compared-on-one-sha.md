---
type: decision
title: Charts and indicators read adjusted prices by default, EPS is compared on one share count
status: active
author: agent
confidence: high
created: 2026-12-27
updated: 2026-12-27
verified_commit: 02942f3c
code_refs:
  - packages/core/src/candles.ts#carriedCandles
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

**EPS.** Each earlier quarter is carried over the stock dividends since, by the ex-date against the day whose shares its EPS counts: `knownFrom`, or the day before the ex-date where net income over EPS shows the results were filed ahead of it, since FinMind gives only the filing deadline. Checked: 6669's 2025 Q3 comes to 27.80, the figure the company restated.

**Not obvious from the code**

- Longbridge restates a US listing's whole EPS history after a split, so it needs no carrying; its past P/E against as-traded closes is still wrong before a split (Linear CHI-219).
- Capital reductions and par value changes are not in FinMind's distributions, so EPS is not carried over those.
- A search engine's date can be when it last crawled a page: a story of 2026-08-04 was stored as 2026-12-25. Firecrawl's scrape metadata carries the page's own `jsonLd` `datePublished`.

**State.** #487 (EPS), #488 (prices), #489 (page date), #490 and #491 merged into develop on 2026-12-27 and carried to alpha the same day (02942f3c). #491 (CHI-228): a weekly or monthly bar is merged on its last session's terms, with the switch off too, since a split inside it otherwise mixed prices and gave weekly backtests a phantom gain or loss.

Related: [[solyx-trend-layers]], [[solyx-backtest-panel]], [[solyx-research-forecast-design]], [[solyx-news-freshness]]
