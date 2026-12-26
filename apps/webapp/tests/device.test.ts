import { afterEach, expect, test, vi } from "vite-plus/test";

import { deviceToken, pairDevice } from "../src/app/device.ts";

afterEach(() => vi.unstubAllGlobals());

/** A browser that keeps what it is told, whose edge answers pairing with `response`. */
function browser(response: Response) {
  const kept = new Map<string, string>();

  vi.stubGlobal("localStorage", {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
  vi.stubGlobal("fetch", async () => response);
}

test("a code the edge refuses pairs nothing and is told apart from a failure", async () => {
  browser(new Response("That code is not the one", { status: 403 }));

  expect(await pairDevice("WRONG", "Phone")).toBe(false);
  expect(deviceToken()).toBe(null);

  browser(new Response("The edge failed", { status: 500 }));

  await expect(pairDevice("RIGHT", "Phone")).rejects.toThrow("The edge failed");
});

test("a browser that paired keeps its token", async () => {
  browser(Response.json({ token: "device-token" }));

  expect(await pairDevice("RIGHT", "Phone")).toBe(true);
  expect(deviceToken()).toBe("device-token");
});
