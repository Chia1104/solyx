import { mapKeys } from "es-toolkit";
import ky from "ky";
import * as z from "zod";

import { failuresOf } from "@solyx/utils/http";
import { parseJson } from "@solyx/utils/json";
import { readRows } from "@solyx/utils/rows";

const answerSchema = z.array(z.record(z.string(), z.unknown()));

const blankSchema = z.string().trim().max(0);

/** A list an exchange publishes as open data, holding the latest day alone. */
export interface ExchangeFeed<Row> {
  exchange: string;
  url: string;
  /** The key that holds a row's company code. */
  code: string;
  rowSchema: z.ZodType<Row>;
}

/** The feed's rows that read; one that answers no list, or rows none of which read, fails. */
export async function readFeed<Row>(
  { exchange, url, code, rowSchema }: ExchangeFeed<Row>,
  fetch?: typeof globalThis.fetch
): Promise<Row[]> {
  const text = await ky
    .get(url, {
      fetch,
      headers: { Accept: "application/json" },
      hooks: failuresOf(exchange),
    })
    .text();

  const answered = parseJson(text, answerSchema);

  if (answered === undefined) {
    throw new Error(`${exchange}: ${url} did not answer a list of rows`);
  }

  // The exchanges pad some keys with spaces, and a feed with nothing on it may answer one row with no code.
  const rows = answered
    .map((row) => mapKeys(row, (_, key) => key.trim()))
    .filter((row) => !blankSchema.safeParse(row[code]).success);

  return readRows(rows, rowSchema, exchange, url);
}
