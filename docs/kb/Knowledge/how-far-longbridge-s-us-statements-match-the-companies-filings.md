---
type: fact
title: How far Longbridge's US statements match the companies' filings
status: active
author: agent
confidence: high
created: 2026-12-27
updated: 2026-12-27
verified_commit: b2c2902c
code_refs:
  - packages/fundamentals/src/longbridge.ts
tags:
  - fundamentals
  - longbridge
approved_at: 2026-12-27
approved_by: auto-approve
---

# How far Longbridge's US statements match the companies' filings

Checked on 2026-12-27 against the SEC's XBRL company facts, after the agent had reported mismatches on TSLA, MU and INTC.

- **Revenue** matched in every quarter of the seven companies compared, net income in nearly all.
- **Operating income** leaves out restructuring, impairments and other unusual items: INTC 2026 Q1 read +934M where the company filed -3,136M. Taking `merger_restructure`, `impairment_gw` and `other_unusual` of the full statement (`/v1/quote/financials/statements`) off it is closer but not exact: over 135 quarters of 17 companies 69 match exactly (37 before) and 16 are more than 10% off (42 before). BA, F, GM, T, SBUX, UPS and MMM stay off, since Longbridge puts lines on its own standard. `other_unusual` sometimes sat below operating income (MU, KO, AVGO), and nothing in the data tells.
- **Gross margin** leaves out charges a company counts in cost of sales, only in quarters with unusual items (four of INTC's, one of TSLA's). It cannot be worked back.
- **EPS** is diluted, and worked out for a fiscal year's last quarter.

So the app never calls US operating income the filed figure: `unusualCharges` marks the quarters, and the agent is told to read the release. Exact figures would need the SEC, which the user ruled out on 2026-10-29 ([[solyx-us-stocks-research]]). Built as #498 (CHI-232) and #499 (CHI-233).

Unchecked when written: that endpoint on the app's own sign-in; an empty operating margin for INTC would mean it cannot be read.

Related: [[charts-and-indicators-read-adjusted-prices-by-default-eps-is-compared-on-one-sha]]
