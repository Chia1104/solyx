import type { AdapterProcess } from "@solyx/agent/external-process";

import type { UtilityChild } from "../../rpc/process-calls.ts";

/** The part of Electron's `MessagePortMain` an adapter is spoken to over, so tests stand in for it. */
export interface BytePort {
  postMessage(message: Uint8Array | null): void;
  on(
    event: "message",
    listener: (message: { data: Uint8Array | null }) => void
  ): void;
}

/**
 * An adapter's process spoken to over `port`, since a utility process has no standard input: each
 * message is bytes of the stream, and `null` its end.
 */
export function connectAdapter(
  child: UtilityChild,
  port: BytePort
): AdapterProcess {
  const exited = new Promise<void>((resolve) => {
    child.on("exit", () => resolve());
  });

  // A stream closed twice, or once its reader gave it up, throws.
  let open = true;

  return {
    input: new WritableStream({
      write: (bytes) => port.postMessage(bytes),
    }),
    output: new ReadableStream({
      start(controller) {
        const close = () => {
          if (open) controller.close();

          open = false;
        };

        port.on("message", ({ data }) => {
          if (data === null) close();
          else if (open) controller.enqueue(data);
        });
        void exited.then(close);
      },
      cancel() {
        open = false;
      },
    }),
    end: () => port.postMessage(null),
    kill: () => child.kill(),
    onExit: (listener) => void exited.then(listener),
  };
}
