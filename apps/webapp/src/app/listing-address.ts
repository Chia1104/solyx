import { pick } from "es-toolkit";

import { ListingTab } from "@solyx/api/listing-tab";
import type { Interval } from "@solyx/core/candles";
import { isEnumValue } from "@solyx/utils/is";

import type { ChartKind } from "../modules/market/chart-kind.ts";
import type { LowerView } from "../modules/market/lower-view.ts";
import type { ResearchPart } from "../modules/research/research-part.ts";

/** The address of whichever page is open, whose tab may be another page's. */
interface OpenSearch {
  tab?: string;
  interval?: Interval;
  view?: LowerView;
  chart?: ChartKind;
  part?: ResearchPart;
}

/** What a listing's page keeps of the address moved from: how it was shown, but not the last listing's own revision. */
export const keptSearch = ({ tab, ...search }: OpenSearch) => ({
  ...pick(search, ["interval", "view", "chart", "part"]),
  tab: tab !== undefined && isEnumValue(ListingTab, tab) ? tab : undefined,
});
