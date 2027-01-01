import { expect, test } from "vite-plus/test";

import { hasGlass } from "../src/main/shell/window-glass.ts";

test.each([
  ["darwin", "27.4.0", true],
  ["win32", "10.0.22621", true],
  ["win32", "10.0.26100", true],
  ["win32", "10.0.22000", false],
  ["win32", "10.0.19045", false],
  ["linux", "6.8.0", false],
] as const)("%s %s has glass: %s", (platform, version, glass) => {
  expect(hasGlass(platform, version)).toBe(glass);
});
