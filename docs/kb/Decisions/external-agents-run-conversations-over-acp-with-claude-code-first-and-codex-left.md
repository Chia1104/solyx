---
type: decision
title: External agents run conversations over ACP, with Claude Code first and Codex left out
status: active
author: agent
confidence: medium
created: 2027-01-02
updated: 2027-01-02
verified_commit: bfc6371c
code_refs:
  - packages/agent/src/external-runtime.ts
  - packages/agent/src/external-process.ts
  - packages/backend/src/modules/agent/external-agents.ts
tags:
  - agent
  - acp
approved_at: 2027-01-02
approved_by: auto-approve
---

# External agents run conversations over ACP, with Claude Code first and Codex left out

2027-01-02, PR #535 (Linear CHI-271). The user approved Solyx as an ACP client and said Codex need not be done: Sign in with ChatGPT already covers its plan, while ACP is the only way to a user's Claude plan.

**Agent's picks, which the user has not reviewed one by one:**

- A runtime of its own in `@solyx/agent` that tells Motoko's events, not a Motoko package, since Motoko's conformance suite assumes the runtime owns the model requests.
- Tools served over MCP on HTTP. MCP over ACP needs no listener but is an unstable RFD, and Antigravity does not take it.
- The mandate never covers an external agent's proposal. Scheduled tasks and conversation names stay on the app's own agent.

**Measured on claude-agent-acp 0.120.1 with Claude Code 2.1.358:**

- `tools: []`, `settingSources: []` and `strictMcpConfig` leave only the app's tools. They are the adapter's options, not the protocol's.
- `allowedTools` skips the auto mode's classifier, about 2 s a call.
- A message that starts with `/` runs Claude's own command even after another text block, so the text is wrapped in one block.
- An MCP call waited 70 s without timing out; longer is unmeasured.
- `session/options` lists the models without a session.
- A packaged app runs the adapter in a utility process once a port stands in for its `process.stdin` and `process.stdout`, which a utility process lacks. Seen in the packed Solyx Test, fuses on.

**The adapter ships with the app**, the user's choice on 2027-01-02 after the first version had them run `npm install -g`. The user installs only Claude Code. T3 Code depends on the Claude Agent SDK the same way; Zed and JetBrains install from the ACP Registry. The adapter is Apache-2.0, but the SDK inside it is under Anthropic's terms while Solyx is AGPL, so it stays a program of its own, in its own bundle and process, with both licenses beside it. Whether it may be distributed so is unconfirmed.

**Left:** CHI-272 (tools that ask, reports, forecasts, MAGI votes), CHI-273 (Antigravity 1.6.7: no flag found that turns its own tools off, so a paper account only). Windows and a live account are unseen. Anthropic's terms do not say whether an app may start the user's installed `claude`.

Related: [[solyx-backend-split]], [[solyx-sandbox-evaluation]], [[solyx-live-trading-plan]]
