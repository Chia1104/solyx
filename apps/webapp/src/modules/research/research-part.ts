import * as z from "zod";

/** What a listing's research tab shows, kept in the URL so a link can open one. */
export const ResearchPart = {
  /** The report in force. */
  View: "view",
  Forecasts: "forecasts",
  /** Every revision of the report, or the one the URL names. */
  History: "history",
} as const;

export type ResearchPart = (typeof ResearchPart)[keyof typeof ResearchPart];

export const researchPartSchema = z.enum(ResearchPart);
