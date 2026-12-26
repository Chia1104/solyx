import { noop } from "es-toolkit";
import { expect, test, vi } from "vite-plus/test";
import * as z from "zod";

import {
  Stance,
  TextKind,
  TextSpeaker,
  TextTopic,
} from "@solyx/core/sentiment";
import { MINUTE_MS } from "@solyx/utils/date";

import {
  CLOUDFLARE_DEFAULT_MODEL,
  createCloudflare,
} from "../src/cloudflare.ts";

import { ANSWERS, TSMC, listingSentSchema } from "./fixtures/system-one.ts";

const OPTIONS = {
  apiKey: "test-token",
  accountId: "account-1",
  model: CLOUDFLARE_DEFAULT_MODEL,
  baseURL: "https://cloudflare.test/client/v4",
};

const URL = `${OPTIONS.baseURL}/accounts/account-1/ai/run/@cf/cloudflare/clef`;

const COMMAND_ANSWERS = {
  changes: { type: "noul", noul: 0.01 },
  network: { type: "noul", noul: 0.02 },
  secrets: { type: "noul", noul: 0.03 },
  runs: { type: "noul", noul: 0.04 },
  privileged: { type: "noul", noul: 0.05 },
};

/** Answers every request the way Cloudflare's API wraps a model's answers, and records what was sent. */
function fakeCloudflare(answers: typeof ANSWERS | typeof COMMAND_ANSWERS) {
  const requests: Request[] = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    requests.push(new Request(input, init));

    return Response.json({
      result: {
        model: "clef",
        answers,
        usage: { input_tokens: 420, output_tokens: 0 },
      },
      success: true,
      errors: [],
      messages: [],
    });
  };

  return { fetch, requests };
}

const commandSentSchema = z.object({
  model: z.string(),
  state: z.object({ shell: z.string(), command: z.string() }),
  questions: z.strictObject({
    changes: z.object({ type: z.literal("noul") }),
    network: z.object({ type: z.literal("noul") }),
    secrets: z.object({ type: z.literal("noul") }),
    runs: z.object({ type: z.literal("noul") }),
    privileged: z.object({ type: z.literal("noul") }),
  }),
});

test("asks the account's model about the listing and maps the answers onto the scale", async () => {
  const { fetch, requests } = fakeCloudflare(ANSWERS);
  const { scorer } = createCloudflare({ ...OPTIONS, fetch });

  const score = await scorer.score({
    ...TSMC,
    title: "法說會前瞻",
    text: "台積電這季應該會上修財測",
  });

  expect(score).toEqual({
    model: "clef",
    relevance: 0.97,
    stance: {
      [Stance.Negative]: 0.01,
      [Stance.LeanNegative]: 0.04,
      [Stance.Neutral]: 0.15,
      [Stance.LeanPositive]: 0.45,
      [Stance.Positive]: 0.35,
    },
    kind: ANSWERS.kind.probabilities,
    topic: ANSWERS.topic.probabilities,
    speaker: ANSWERS.speaker.probabilities,
  });

  const [request] = requests;

  expect(request.url).toBe(URL);
  expect(request.headers.get("Authorization")).toBe("Bearer test-token");

  const body = listingSentSchema.parse(await request.json());

  expect(body.model).toBe(CLOUDFLARE_DEFAULT_MODEL);
  expect(body.state).toEqual({
    listing: {
      market: "TW",
      code: "2330",
      name: "台積電",
      englishName: "TSMC",
    },
    title: "法說會前瞻",
    text: "台積電這季應該會上修財測",
    source: { site: "forum.test", url: "https://forum.test/post/1" },
  });
  expect(Object.keys(body.questions.speaker.criteria)).toEqual(
    Object.values(TextSpeaker)
  );
  expect(Object.keys(body.questions.kind.criteria)).toEqual(
    Object.values(TextKind)
  );
  expect(Object.keys(body.questions.topic.criteria)).toEqual(
    Object.values(TextTopic)
  );
  expect(body.questions.stance.criteria).toHaveLength(
    Object.values(Stance).length
  );
});

test("judges a command on the model the settings name", async () => {
  const { fetch, requests } = fakeCloudflare(COMMAND_ANSWERS);

  const { commandJudge } = createCloudflare({
    ...OPTIONS,
    model: "clef-flash",
    fetch,
  });

  expect(
    await commandJudge.judge({ command: "ls -la", shell: "bash" })
  ).toEqual({
    model: "clef",
    changes: 0.01,
    network: 0.02,
    secrets: 0.03,
    runs: 0.04,
    privileged: 0.05,
  });

  const [request] = requests;

  expect(request.url).toBe(`${URL}-flash`);

  const body = commandSentSchema.parse(await request.json());

  expect(body.model).toBe("clef-flash");
  expect(body.state).toEqual({ shell: "bash", command: "ls -la" });
});

test("fails with Cloudflare's reason and without the token", async () => {
  const { scorer } = createCloudflare({
    ...OPTIONS,
    fetch: async () =>
      Response.json(
        {
          result: null,
          success: false,
          errors: [{ code: 10000, message: "Authentication error" }],
        },
        { status: 401 }
      ),
  });

  const failure = scorer.score({ ...TSMC, text: "台積電" });

  await expect(failure).rejects.toThrow(
    "Cloudflare Workers AI answered 401: Authentication error"
  );
  await expect(failure).rejects.not.toThrow(OPTIONS.apiKey);
});

test("asks again after Cloudflare says it is busy", async () => {
  const { fetch, requests } = fakeCloudflare(ANSWERS);
  const busy = [Response.json({ errors: [] }, { status: 429 })];

  const { scorer } = createCloudflare({
    ...OPTIONS,
    fetch: async (input, init) => busy.pop() ?? fetch(input, init),
  });

  const score = await scorer.score({ ...TSMC, text: "台積電" });

  expect(score.model).toBe("clef");
  expect(requests).toHaveLength(1);
});

test("gives up on a connection that never answers", async () => {
  vi.useFakeTimers();

  try {
    const { scorer } = createCloudflare({
      ...OPTIONS,
      fetch: () => new Promise(noop),
    });

    const failure = expect(
      scorer.score({ ...TSMC, text: "台積電" })
    ).rejects.toThrow(/^Cloudflare Workers AI: Request timed out/);

    await vi.advanceTimersByTimeAsync(MINUTE_MS);
    await failure;
  } finally {
    vi.useRealTimers();
  }
});

test("a judgement the caller stops ends with the caller's reason", async () => {
  const stopped = new AbortController();

  const { commandJudge } = createCloudflare({
    ...OPTIONS,
    fetch: async (input, init) => {
      stopped.abort();
      new Request(input, init).signal.throwIfAborted();

      return Response.json({});
    },
  });

  await expect(
    commandJudge.judge(
      { command: "ls -la", shell: "bash" },
      { signal: stopped.signal }
    )
  ).rejects.toMatchObject({ name: "AbortError" });
});
