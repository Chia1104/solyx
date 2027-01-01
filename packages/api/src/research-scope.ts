import * as z from "zod";

/** Which reports the research page lists, kept in the URL so going back to it lists the same. */
export const ResearchScope = {
  All: "all",
  /** Those with something their next revision takes in. */
  Waiting: "waiting",
  /** Those whose view was taken lately. */
  Changed: "changed",
} as const;

export type ResearchScope = (typeof ResearchScope)[keyof typeof ResearchScope];

export const researchScopeSchema = z.enum(ResearchScope);
