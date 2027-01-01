import * as z from "zod";

/** The account page's tabs, kept in the URL so a link can open one. */
export const AccountTab = {
  /** What the account is worth and holds. */
  Holdings: "holdings",
  /** Its orders still working and its fills. */
  Orders: "orders",
  /** What its closed round trips made. */
  Review: "review",
} as const;

export type AccountTab = (typeof AccountTab)[keyof typeof AccountTab];

export const accountTabSchema = z.enum(AccountTab);
