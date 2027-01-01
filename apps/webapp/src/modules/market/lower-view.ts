import * as z from "zod";

/** What the pane under a listing's chart shows, kept in the URL so a link can open one. */
export const LowerView = {
  News: "news",
  /** Its dates ahead. */
  Dates: "dates",
  Flows: "flows",
  Orders: "orders",
  Backtest: "backtest",
} as const;

export type LowerView = (typeof LowerView)[keyof typeof LowerView];

export const lowerViewSchema = z.enum(LowerView);
