---
type: fact
title: Check the audit gate with the repository's fallow, since the global one is older
status: active
author: agent
confidence: medium
created: 2027-01-02
updated: 2027-01-02
tags:
  - fallow
  - ci
approved_at: 2027-01-02
approved_by: auto-approve
---

# Check the audit gate with the repository's fallow, since the global one is older

On 2027-01-02 a bare `fallow audit` passed while CI's `audit` job failed PR #535: the global install was 3.35.0 and the repository pins 3.59.1, which counts complexity differently (AgentComposer read 36 globally, 17 pinned) and so tells inherited findings from introduced ones differently.

Run what CI runs: `FALLOW_AUDIT_BASE=origin/develop vp exec fallow audit`.

`fallow-mcp` comes from the same global install, so its answers have the same gap until `vp install -g fallow@<the pinned version>`.

Related: [[solyx-fallow-setup]], [[solyx-test-run-quirks]]
