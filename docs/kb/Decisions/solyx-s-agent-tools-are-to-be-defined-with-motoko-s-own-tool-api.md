---
type: decision
title: Solyx's agent tools are to be defined with Motoko's own tool API
status: active
author: agent
confidence: high
created: 2026-12-24
updated: 2026-12-24
tags:
  - agent
  - motoko
approved_at: 2026-12-24
approved_by: auto-approve
---

# Solyx's agent tools are to be defined with Motoko's own tool API

On 2026-12-24 the user said they want tools defined through Motoko (`/Users/chia1104/Documents/GitHub/agent-kit`), because other projects will use it too and the rules a tool runs by should be maintained there alone. Saving lines in solyx is not the reason: few would go.

Until Motoko covers what the tools need, they stay pi-durable extensions behind solyx's own `defineTool`. What is missing for a plain tool: a `requestId`, an error result that keeps its details, a check before the approval gate (Motoko's is an app extension's only), and state kept with the conversation. The order proposed is requestId and isError, then check, then state after a written design. Whether plain tools become model-only by default on pi was still the user's to decide.

Proposed to stay out of Motoko: the ask/auto/bypass modes until a second project needs them, and bash, MCP, codemode and prompt sections as pi extensions.
