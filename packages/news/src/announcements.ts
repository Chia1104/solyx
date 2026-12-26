import { orderBy } from "es-toolkit";
import * as z from "zod";

import { Market, exchangeMidnight } from "@solyx/core/market";
import { NewsChannel, TimePrecision } from "@solyx/core/news";
import type { NewsQuery, NewsSource } from "@solyx/core/news";
import { twRocDaySchema } from "@solyx/core/rules/tw";
import { normalizeSpace } from "@solyx/utils/text";

import { readFeed } from "./exchange-feed.ts";
import type { ExchangeFeed } from "./exchange-feed.ts";

const announcementFields = {
  發言日期: z.string().refine((day) => twRocDaySchema.safeParse(day).success),
  發言時間: z.string(),
  主旨: z.string(),
  說明: z.string().catch(""),
};

// The feeds name the company code differently.
const twseRowSchema = z
  .object({ 公司代號: z.string(), ...announcementFields })
  .transform(({ 公司代號, ...row }) => ({ code: 公司代號, ...row }));

const tpexRowSchema = z
  .object({ SecuritiesCompanyCode: z.string(), ...announcementFields })
  .transform(({ SecuritiesCompanyCode, ...row }) => ({
    code: SecuritiesCompanyCode,
    ...row,
  }));

type AnnouncementRow = z.infer<typeof twseRowSchema>;

// Each lists the previous day's material information, for listed and OTC companies.
const TWSE_FEED: ExchangeFeed<AnnouncementRow> = {
  exchange: "TWSE",
  url: "https://openapi.twse.com.tw/v1/opendata/t187ap04_L",
  code: "公司代號",
  rowSchema: twseRowSchema,
};

const TPEX_FEED: ExchangeFeed<AnnouncementRow> = {
  exchange: "TPEx",
  url: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O",
  code: "SecuritiesCompanyCode",
  rowSchema: tpexRowSchema,
};

/** When it was announced, from the ROC date (`1151002`) and time (`70003`) on Taipei's clock. */
function announcedAt(date: string, time: string): Date {
  const day = twRocDaySchema.parse(date);

  const clock = time.padStart(6, "0");

  const seconds =
    Number(clock.slice(0, 2)) * 3600 +
    Number(clock.slice(2, 4)) * 60 +
    Number(clock.slice(4));

  return new Date((exchangeMidnight(Market.TW, day) + seconds) * 1000);
}

export interface AnnouncementsOptions {
  /** @default globalThis.fetch */
  fetch?: typeof fetch;
}

/**
 * Material information Taiwan companies file through MOPS, from TWSE's and TPEx's open data. Each
 * feed holds only the latest day, so older announcements are not found.
 */
export function createAnnouncements(
  options: AnnouncementsOptions = {}
): NewsSource {
  return {
    id: "mops-announcements",
    channel: NewsChannel.Announcement,
    markets: [Market.TW],

    async search({ symbol, since, limit }: NewsQuery) {
      const feeds = await Promise.all([
        readFeed(TWSE_FEED, options.fetch),
        readFeed(TPEX_FEED, options.fetch),
      ]);

      const items = feeds
        .flat()
        .filter((row) => row.code.trim() === symbol.symbol)
        .flatMap((row) => {
          const at = announcedAt(row.發言日期, row.發言時間);

          return at < since
            ? []
            : [
                {
                  // An announcement has no address; its company, time and subject tell it apart.
                  id: `${row.code}:${row.發言日期}:${row.發言時間}:${row.主旨}`,
                  url: null,
                  title: normalizeSpace(row.主旨),
                  snippet: row.說明.replace(/\r\n/g, "\n").trim(),
                  site: "mops.twse.com.tw",
                  published: { at, precision: TimePrecision.Minute },
                  votes: null,
                },
              ];
        });

      return orderBy(
        items,
        [(item) => item.published.at.getTime()],
        ["desc"]
      ).slice(0, limit);
    },
  };
}
