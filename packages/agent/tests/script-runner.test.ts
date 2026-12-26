import { expect, test } from "vite-plus/test";
import * as z from "zod";

import { createScriptRunner, scriptFunction } from "../src/script-runner.ts";

test("a script past its deadline is stopped, and the model is told why", async () => {
  const runner = createScriptRunner();

  expect(await runner.run("while (true) {}", { timeoutMs: 100 })).toEqual({
    ok: false,
    output: "The script ran past 0.1 seconds and was stopped",
  });
});

test("a script past its deadline stops the function it waits on", async () => {
  const runner = createScriptRunner();
  let waiting: AbortSignal | undefined;

  const wait = scriptFunction({
    name: "wait",
    description: "Never answers.",
    input: z.object({}),
    output: z.null(),
    run: (_input, signal) => {
      waiting = signal;

      return new Promise<null>(() => undefined);
    },
  });

  await runner.run("await tools.wait({})", { tools: [wait], timeoutMs: 500 });

  expect(waiting?.aborted).toBe(true);
});

test("a script that prints past the limit still shows its error", async () => {
  const runner = createScriptRunner();

  const { ok, output } = await runner.run(
    'console.log("x".repeat(30_000)); throw new Error("no bars for 2330");',
    {}
  );

  expect(ok).toBe(false);
  expect(output).toContain("cut at 20000 characters");
  expect(output).toContain("no bars for 2330");
});

test("closing the runner stops a script that has no deadline", async () => {
  const runner = createScriptRunner();
  const running = runner.run("while (true) {}", {});

  await runner.close();

  expect(await running).toMatchObject({ ok: false });
});
