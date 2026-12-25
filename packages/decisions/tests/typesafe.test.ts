import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  Stance,
  TextKind,
  TextSpeaker,
  TextTopic,
} from "@solyx/core/sentiment";

import { TYPESAFE_DEFAULT_MODEL, createTypeSafe } from "../src/typesafe.ts";

import { readSent } from "./fixtures/sent.ts";
import {
  ANSWERS,
  TSMC,
  fakeTypeSafe,
  listingSentSchema,
} from "./fixtures/system-one.ts";

const BASE_URL = "https://decisions.test";

afterEach(() => {
  vi.unstubAllEnvs();
});

test("asks about the listing and maps the answers onto the scale", async () => {
  const { fetch, requests } = fakeTypeSafe(ANSWERS);

  const { scorer } = createTypeSafe({
    apiKey: "test-key",
    model: TYPESAFE_DEFAULT_MODEL,
    baseURL: BASE_URL,
    fetch,
  });

  const score = await scorer.score({
    ...TSMC,
    title: "法說會前瞻",
    text: "台積電這季應該會上修財測",
  });

  expect(score).toEqual({
    model: "jev-1.13.0",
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

  expect(request.url).toBe(`${BASE_URL}/v1/systemone`);
  expect(request.headers.get("Authorization")).toBe("Bearer test-key");

  const body = await readSent(request, listingSentSchema);

  expect(body.model).toBe(TYPESAFE_DEFAULT_MODEL);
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

test("never takes the key, endpoint or model from the environment", async () => {
  vi.stubEnv("TYPESAFE_API_KEY", "env-key");
  vi.stubEnv("TYPESAFE_BASE_URL", "https://env.test");
  vi.stubEnv("TYPESAFE_DEFAULT_MODEL", "env-model");

  const { fetch, requests } = fakeTypeSafe(ANSWERS);

  const { scorer } = createTypeSafe({
    apiKey: "test-key",
    model: "jev-preview",
    baseURL: BASE_URL,
    fetch,
  });

  await scorer.score({ ...TSMC, text: "台積電" });

  const [request] = requests;

  expect(request.url).toBe(`${BASE_URL}/v1/systemone`);
  expect(request.headers.get("Authorization")).toBe("Bearer test-key");
  expect((await readSent(request, listingSentSchema)).model).toBe(
    "jev-preview"
  );
});

test("cuts long texts to what the model reads", async () => {
  const { fetch, requests } = fakeTypeSafe(ANSWERS);

  const { scorer } = createTypeSafe({
    apiKey: "test-key",
    model: TYPESAFE_DEFAULT_MODEL,
    baseURL: BASE_URL,
    fetch,
  });

  await scorer.score({ ...TSMC, listing: null, text: "漲".repeat(20_000) });

  const { state } = await readSent(requests[0], listingSentSchema);

  expect(state.text).toHaveLength(12_000);
  expect(state.listing).toEqual({
    market: "TW",
    code: "2330",
    name: null,
    englishName: null,
  });
  expect(state.title).toBeNull();
});
