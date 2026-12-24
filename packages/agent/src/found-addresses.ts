import { defineState } from "@chia1104/motoko-core";
import type { StateReader, ToolState } from "@chia1104/motoko-core";
import { uniq } from "es-toolkit";
import * as z from "zod";

/**
 * The addresses the conversation's own searches and news showed the model. A page among them was
 * found by the app rather than written by the model, so it can carry nothing the model put in it.
 */
const FoundAddresses = defineState({
  name: "found_addresses",
  schema: z.object({ urls: z.array(z.string()) }),
  initial: { urls: [] },
});

/** Notes the addresses a tool's result shows the model. */
export function rememberAddresses(state: ToolState, urls: readonly string[]) {
  if (urls.length === 0) return;

  state.update(FoundAddresses, (found) => ({
    urls: uniq([...found.urls, ...urls]),
  }));
}

/** Whether the conversation's searches or news showed exactly this address. */
export const isFoundAddress = async (state: StateReader, url: string) =>
  (await state.get(FoundAddresses)).urls.includes(url);
