import { expect, test, vi } from "vite-plus/test";

import { connectAdapter } from "../src/modules/agent/adapter-process.ts";
import type { BytePort } from "../src/modules/agent/adapter-process.ts";

/** An adapter's process the test speaks for. */
function setup() {
  const postMessage = vi.fn();
  let tell: Parameters<BytePort["on"]>[1] = vi.fn();
  let exit: (code: number) => void = vi.fn();

  const adapter = connectAdapter(
    {
      on(_event, listener) {
        exit = listener;
      },
      kill: vi.fn(),
    },
    {
      postMessage,
      on(_event, listener) {
        tell = listener;
      },
    }
  );

  return {
    adapter,
    postMessage,
    tell: (data: Uint8Array | null) => tell({ data }),
    exit: () => exit(0),
  };
}

const bytes = (text: string) => new TextEncoder().encode(text);

test("bytes go both ways as they come, and the end is told as such", async () => {
  const { adapter, postMessage, tell } = setup();

  await adapter.input.getWriter().write(bytes("ask"));
  adapter.end();
  expect(postMessage.mock.calls).toEqual([[bytes("ask")], [null]]);

  tell(bytes("ans"));
  tell(bytes("wer"));
  tell(null);
  // Said after its end, as a process on its way out may.
  tell(bytes("late"));

  expect(await new Response(adapter.output).text()).toBe("answer");
});

test("a process may end after its output was given up", async () => {
  const { adapter, tell, exit } = setup();
  const ended = vi.fn();

  await adapter.output.cancel();
  tell(bytes("late"));
  exit();
  adapter.onExit(ended);

  await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce());
});

test("a process that ends ends its output, and tells whoever asks later too", async () => {
  const { adapter, exit } = setup();
  const before = vi.fn();
  const after = vi.fn();

  adapter.onExit(before);
  exit();

  expect(await new Response(adapter.output).text()).toBe("");

  adapter.onExit(after);
  await vi.waitFor(() => expect(after).toHaveBeenCalledOnce());
  expect(before).toHaveBeenCalledOnce();
});
