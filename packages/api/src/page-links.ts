import { ResearchTab } from "./research-scope.ts";

/** The pages' addresses in the router's hash, which the agent's replies link to. */
export const ACCOUNT_LINK = "#/account";

export const RESEARCH_LINK = "#/research";

export const THEMES_LINK = `${RESEARCH_LINK}?tab=${ResearchTab.Themes}`;

export const TASKS_LINK = "#/tasks";
