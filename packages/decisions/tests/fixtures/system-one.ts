import * as z from "zod";

import { Market } from "@solyx/core/market";

/** A listing and where a text about it was published, as the scorer takes them. */
export const TSMC = {
  symbol: { market: Market.TW, symbol: "2330" },
  listing: { name: "台積電", englishName: "TSMC" },
  site: "forum.test",
  url: "https://forum.test/post/1",
};

/** A System One model's answers about a text and its listing. */
export const ANSWERS = {
  relevance: { type: "noul", noul: 0.97 },
  stance: {
    type: "score",
    score: 3.1,
    confidence: 0.8,
    legend: {},
    probabilities: { 0: 0.01, 1: 0.04, 2: 0.15, 3: 0.45, 4: 0.35 },
  },
  kind: {
    type: "choice",
    choice: "opinion",
    confidence: 0.9,
    probabilities: { report: 0.08, opinion: 0.9, promotion: 0.02 },
  },
  topic: {
    type: "choice",
    choice: "guidance",
    confidence: 0.7,
    probabilities: {
      earnings: 0.1,
      guidance: 0.7,
      business: 0.1,
      capital: 0,
      analyst: 0.05,
      legal: 0,
      market: 0.05,
      other: 0,
    },
  },
  speaker: {
    type: "choice",
    choice: "investor",
    confidence: 0.8,
    probabilities: {
      company: 0,
      outlet: 0.1,
      investor: 0.85,
      reference: 0.05,
      other: 0,
    },
  },
};

/** What a scorer sends; strict about the questions, so one added or dropped fails. */
export const listingSentSchema = z.object({
  model: z.string(),
  state: z.object({
    listing: z.object({
      market: z.string(),
      code: z.string(),
      name: z.string().nullable(),
      englishName: z.string().nullable(),
    }),
    title: z.string().nullable(),
    text: z.string(),
    source: z.object({ site: z.string(), url: z.string().nullable() }),
  }),
  questions: z.strictObject({
    relevance: z.object({ type: z.literal("noul") }),
    stance: z.object({
      type: z.literal("score"),
      criteria: z.array(z.string()),
    }),
    kind: z.object({
      type: z.literal("choice"),
      criteria: z.record(z.string(), z.string()),
    }),
    topic: z.object({
      type: z.literal("choice"),
      criteria: z.record(z.string(), z.string()),
    }),
    speaker: z.object({
      type: z.literal("choice"),
      criteria: z.record(z.string(), z.string()),
    }),
  }),
});

interface Answer {
  type: string;
  noul?: number;
  score?: number;
  probabilities?: Record<string, number>;
}

/** Answers every request the way TypeSafe's API does, and records what was sent. */
export function fakeTypeSafe(answers: Record<string, Answer>) {
  const requests: Request[] = [];

  const fetch = async (input: string, init?: RequestInit) => {
    requests.push(new Request(input, init));

    return Response.json({
      model: "jev-1.13.0",
      answers,
      usage: { input_tokens: 420, output_tokens: 40 },
    });
  };

  return { fetch, requests };
}
