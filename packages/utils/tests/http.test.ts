import ky from "ky";
import { expect, test } from "vite-plus/test";
import * as z from "zod";

import { failuresOf } from "../src/http.ts";

const reasonSchema = z
  .object({ error: z.string() })
  .transform(({ error }) => error);

const failing = (fetch: typeof globalThis.fetch) =>
  ky
    .create({ fetch, retry: 0, hooks: failuresOf("The source", reasonSchema) })
    .get("https://source.example/list");

test("a refusal names the source, its status and the reason it gives", async () => {
  await expect(
    failing(async () =>
      Response.json({ error: "no such list" }, { status: 404 })
    )
  ).rejects.toThrow(/^The source answered 404: no such list$/);
});

test("a refusal without a reason that reads names the source and its status", async () => {
  await expect(
    failing(async () => new Response("<html>", { status: 502 }))
  ).rejects.toThrow(/^The source answered 502$/);
});

test("a source that cannot be reached is named too", async () => {
  await expect(
    failing(async () => {
      throw new Error("connection reset");
    })
  ).rejects.toThrow(/^The source: .+/);
});

test("a request its caller stops fails with the caller's reason alone", async () => {
  await expect(
    failing(async () => {
      throw new DOMException("stopped", "AbortError");
    })
  ).rejects.toThrow(/^stopped$/);
});
