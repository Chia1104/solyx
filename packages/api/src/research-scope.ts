import * as z from "zod";

/** The research page's tabs, kept in the URL so a link can open one. */
export const ResearchTab = {
  /** Every listing's report. */
  Reports: "reports",
  /** What the app watches in the world for the user. */
  Themes: "themes",
} as const;

export type ResearchTab = (typeof ResearchTab)[keyof typeof ResearchTab];

export const researchTabSchema = z.enum(ResearchTab);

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
