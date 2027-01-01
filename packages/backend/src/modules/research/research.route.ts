import { contractOS } from "../../rpc/context.ts";

// Reading only: reports and forecasts are the agent's to write, through its tools.
export const researchRouter = contractOS.research.router({
  coverage: contractOS.research.coverage.handler(({ context, input }) =>
    context.research.desk.coverage(input)
  ),
  entries: contractOS.research.entries.handler(({ context }) =>
    context.research.desk.entries()
  ),
  standing: contractOS.research.standing.handler(({ context, input }) =>
    context.research.desk.standing(input)
  ),
  revisions: contractOS.research.revisions.handler(({ context, input }) =>
    context.research.desk.revisions(input)
  ),
  revision: contractOS.research.revision.handler(
    ({ context, input: { symbol, revision } }) =>
      context.research.desk.revision(symbol, revision) ?? null
  ),
  changes: contractOS.research.changes.handler(({ context, signal }) =>
    context.windowEvents.subscribe("research:changed", { signal })
  ),
});
