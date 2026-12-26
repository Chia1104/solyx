import { expect, test } from "vite-plus/test";

import { AttachmentRefusal } from "@solyx/agent/attachment";

import { FileRefusal, readFile } from "../src/modules/agent/composer-files.ts";

test("a file the browser cannot read is refused rather than thrown", async () => {
  const moved = new File(["gone"], "moved.csv");

  moved.arrayBuffer = () =>
    Promise.reject(new DOMException("Not found", "NotFoundError"));

  await expect(readFile(moved)).resolves.toEqual({
    refusal: FileRefusal.ReadFailed,
  });
});

test("a file the backend would refuse keeps its own reason", async () => {
  const binary = new File([new Uint8Array([0, 1, 2])], "data.bin");

  await expect(readFile(binary)).resolves.toEqual({
    refusal: AttachmentRefusal.Unsupported,
  });
});
