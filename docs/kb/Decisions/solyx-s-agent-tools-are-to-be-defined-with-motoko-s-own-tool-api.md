---
type: decision
title: Solyx's agent tools are to be defined with Motoko's own tool API
status: active
author: agent
confidence: high
created: 2026-12-24
updated: 2026-12-24
verified_commit: 152809ec
code_refs:
  - packages/agent/src/approval.ts
  - packages/agent/src/runtime.ts
tags:
  - agent
  - motoko
approved_at: 2026-12-24
approved_by: auto-approve
---

On 2026-12-24 the user said they want tools defined through Motoko (`/Users/chia1104/Documents/GitHub/agent-kit`), because other projects will use it too and the rules a tool runs by should be maintained there alone. Saving lines in solyx is not the reason.

Motoko gained what the tools lacked the same day (motoko#86, #87, #89, #90, #91: model-only by default, `requestId` and `isError`, a tool's own `check`, `defineState`). Solyx moved onto it in #423, #424 and #425, on `alpha`. A gap found in a tool is therefore closed in Motoko, not worked around in solyx.

What Motoko does not do, and how solyx lives with it:

- An agent's tools are fixed as the runtime is made. Tools that come and go with a setting are taken out of a run through the session's tool selection (`withheld`); tools that come and go with a connection (MCP) stay a pi-durable extension.
- The ask/auto/bypass modes stay solyx's until a second project needs them, as do bash, MCP, code mode, hooks and prompt sections as pi extensions.
- An app extension's own `check` in Motoko has no user in solyx any more, so Motoko may drop it.
