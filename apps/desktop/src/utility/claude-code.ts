import { Console } from "node:console";
import { Readable, Writable } from "node:stream";

import { serveAcp } from "@agentclientprotocol/claude-agent-acp";

/**
 * Serves Claude Code's adapter on `port`. The adapter reads its process's input and writes its
 * output, which a utility process has none of, so the port stands in for both: each message is bytes
 * of the stream, and `null` its end.
 */
async function serve(port: Electron.MessagePortMain) {
  const input = new Readable({ read: () => undefined });

  const output = new Writable({
    write(chunk: Buffer, _encoding, done) {
      // Copied, since a chunk may share its memory with others.
      port.postMessage(new Uint8Array(chunk));
      done();
    },
  });

  // Whatever it logs would otherwise go out between the protocol's messages.
  globalThis.console = new Console(process.stderr);
  Object.defineProperties(process, {
    stdin: { value: input },
    stdout: { value: output },
  });

  port.on("message", ({ data }: { data: Uint8Array | null }) => {
    input.push(data);
  });

  const { closed, dispose } = serveAcp(undefined, { protocols: "v1" });

  port.start();

  // Ends the Claude Code it started before the process goes.
  await closed;
  await dispose();
  process.exit();
}

// The main process hands over one end of a channel as the process starts.
process.parentPort.once("message", ({ ports: [port] }) => void serve(port));
