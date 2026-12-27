---
type: fact
title: The model providers and pi-durable must resolve to one copy of pi-ai
status: active
author: agent
confidence: high
created: 2026-12-24
updated: 2026-12-24
tags:
  - agent
  - pnpm
  - pi
approved_at: 2026-12-24
approved_by: auto-approve
---

# The model providers and pi-durable must resolve to one copy of pi-ai

pi-ai keeps the providers' cleanup in module state (`session-resources.js`): the Anthropic and Codex providers register theirs there, and pi-durable's harness runs them (`cleanupSessionResources`) as a conversation ends. With two copies of pi-ai the cleanup never reaches the providers, and nothing reports it.

pnpm makes a second copy whenever two workspace packages resolve pi-ai's optional peers (`ws`, `supports-color`) differently. Seen 2026-12-24 while moving the providers and sign-ins out of `@solyx/agent` into a package of their own: the new package got `supports-color@10` and `ws@8.22`, the agent `supports-color@7` and `ws@8.21`. `pnpm dedupe` does not join them. The move was taken back (Linear CHI-159, Backlog).

Check before splitting a package that builds providers, or after a bump: compare `readlink -f packages/<name>/node_modules/@earendil-works/pi-ai`. Copies used only for types or storage, as in `@solyx/backend` and `@solyx/db`, do no harm.
