import {
  access,
  mkdir,
  mkdtemp,
  rm,
  rmdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { realpath } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { foldEvents } from "@chia1104/motoko-wire";
import {
  contentText,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { FauxResponseFactory } from "@earendil-works/pi-ai";
import {
  getCurrentSystemPrompt,
  getCurrentTools,
} from "@earendil-works/pi-ai/utils/transcript";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import {
  SANDBOX_SUPPORTED,
  createSandbox,
  sandboxProblems,
} from "../src/sandbox.ts";
import { createShell } from "../src/shell.ts";
import type { ShellOptions } from "../src/shell.ts";
import { AgentToolName, ApprovalMode } from "../src/wire.ts";

import { agentFixture } from "./fixtures/agent.ts";

// The commands below are bash; Windows runs PowerShell.
const posix = test.skipIf(process.platform === "win32");

// The sandbox runs where the system has one and what it needs is there, as CI may not have it.
const sandboxed = test.runIf(
  SANDBOX_SUPPORTED && (await sandboxProblems()).length === 0
);

const supported = test.runIf(SANDBOX_SUPPORTED);

let directory: string;

/**
 * Stands in for the user's home, the app's settings, a skill offered inside them, and two shared
 * skills that are links, one to the whole home and one to `/var/tmp`.
 */
const placesIn = (directory: string) => ({
  home: join(directory, "home"),
  app: join(directory, "home", ".solyx"),
  skill: join(directory, "home", ".solyx", "skills", "notes"),
  link: join(directory, "home", ".agents", "skills", "everything"),
  system: join(directory, "home", ".agents", "skills", "system"),
});

let places: ReturnType<typeof placesIn>;

const closers: (() => Promise<void>)[] = [];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-shell-"));
  places = placesIn(directory);
  await mkdir(places.skill, { recursive: true });
  await writeFile(join(places.home, "diary.txt"), "diary-secret");
  await writeFile(join(places.app, "config.json"), "config-secret");
  await writeFile(join(places.skill, "SKILL.md"), "skill-body");
  await mkdir(join(places.link, ".."), { recursive: true });
  await symlink(places.home, places.link);
  await symlink(await realpath("/var/tmp"), places.system);
  vi.stubEnv("SOLYX_TEST_KEY", "leaked");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(closers.splice(0).map((close) => close()));
  await rm(directory, { recursive: true, force: true });
});

/**
 * The agent on the shell alone, while `on` says the user has it switched on and `sandbox` that
 * they keep its sandbox on, which the tests not about the sandbox leave off. `judge` stands in for
 * the decisions model, which no one has set up unless a test says so.
 */
function setup({
  on = () => true,
  sandbox = () => false,
  judge = async () => undefined,
  path = async () => process.env.PATH,
}: {
  on?: () => boolean;
  sandbox?: () => boolean;
  judge?: ShellOptions["judge"];
  path?: ShellOptions["path"];
} = {}) {
  const offered: string[][] = [];
  const prompts: string[] = [];
  /** What the command printed, as the model read it in the request after it. */
  let output = "";

  const box = SANDBOX_SUPPORTED
    ? createSandbox({ home: places.home, appFolders: [places.app] })
    : undefined;

  const shell = createShell({
    workspace: (id) => join(directory, id),
    path,
    judge,
    sandbox: {
      box,
      enabled: sandbox,
      readable: async () => [places.skill, places.link, places.system],
    },
  });

  if (box) closers.push(box.close);

  const { runtime, faux, events, ended } = agentFixture({
    extensions: async ({ guard }) => ({
      offered: on() ? [shell.extension(guard)] : [],
      deferred: [],
    }),
    env: shell.env,
  });

  // Answers "Done.", noting which tools the request offered and what the command printed.
  const done: FauxResponseFactory = (context) => {
    offered.push(getCurrentTools(context.messages).map((tool) => tool.name));
    prompts.push(getCurrentSystemPrompt(context.messages));

    for (const message of context.messages) {
      if (message.role === "toolResult") output = contentText(message.content);
    }

    return fauxAssistantMessage("Done.");
  };

  const call = () =>
    foldEvents(events).items.find((item) => item.kind === "tool");

  /** Starts a run whose reply runs `command`, in a conversation set to `mode`. */
  async function start(command: string, mode: ApprovalMode = ApprovalMode.Ask) {
    const { id } = await runtime.create({
      model: null,
      thinking: null,
      approvalMode: mode,
    });

    faux.setResponses([
      fauxAssistantMessage(fauxToolCall(AgentToolName.Bash, { command }), {
        stopReason: "toolUse",
      }),
      done,
    ]);

    await runtime.send(id, { text: "Run it", context: "" });

    return id;
  }

  /** Starts such a run, resolving once its command waits for the user. */
  async function ask(command: string, mode?: ApprovalMode) {
    const id = await start(command, mode);

    await vi.waitFor(() =>
      expect(call()).toMatchObject({ status: "awaiting_approval" })
    );

    const waiting = call();

    if (waiting?.kind !== "tool") throw new Error("No call");

    return { id, toolCallId: waiting.toolCallId };
  }

  return {
    faux,
    runtime,
    events,
    offered,
    prompts,
    done,
    call,
    output: () => output,
    ended,
    start,
    ask,
  };
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false
  );

posix(
  "a command waits for the user, then runs in its conversation's folder without the app's environment",
  async () => {
    const { runtime, call, output, ended, ask } = setup();

    const { id, toolCallId } = await ask(
      `printf '%s|%s|' "$PWD" "$SOLYX_TEST_KEY"; touch made`
    );

    // Nothing of the command has happened while it waits.
    expect(await exists(join(directory, id))).toBe(false);

    await runtime.approve(id, toolCallId, true);
    await ended();

    expect(call()).toMatchObject({ status: "ok" });
    expect(output()).toMatch(new RegExp(`/${id}\\|\\|$`));
    expect(await exists(join(directory, id, "made"))).toBe(true);

    await runtime.close();
  }
);

posix("a command the user refuses never runs", async () => {
  const { runtime, call, ended, ask } = setup();
  const { id, toolCallId } = await ask("touch made");

  await runtime.approve(id, toolCallId, false);
  await ended();

  expect(call()).toMatchObject({ status: "error" });
  expect(await exists(join(directory, id, "made"))).toBe(false);

  await runtime.close();
});

posix(
  "in a conversation set to auto, a command the model judges harmless runs unasked, and the call says who allowed it",
  async () => {
    const judge = vi.fn(async () => ({ changes: 0.04, network: 0.02 }));
    const { runtime, events, call, output, ended, start } = setup({ judge });

    await start("printf ok", ApprovalMode.Auto);
    await ended();

    expect(judge).toHaveBeenCalledWith(
      { command: "printf ok", shell: "bash" },
      expect.anything()
    );
    expect(call()).toMatchObject({
      status: "ok",
      approval: { approved: true, auto: true },
    });
    expect(output()).toBe("ok");
    expect(events.some((event) => event.type === "approval:request")).toBe(
      false
    );

    await runtime.close();
  }
);

posix.each([
  ["one risk is likely", async () => ({ changes: 0.04, network: 0.9 })],
  ["no decisions model is set up", async () => undefined],
  [
    "the judgement fails",
    async () => {
      throw new Error("The decisions API is down");
    },
  ],
] satisfies [string, ShellOptions["judge"]][])(
  "in a conversation set to auto, a command still asks when %s",
  async (_case, judge) => {
    const { runtime, call, ended, ask } = setup({ judge });
    const { id, toolCallId } = await ask("printf ok", ApprovalMode.Auto);

    await runtime.approve(id, toolCallId, true);
    await ended();

    expect(call()).toMatchObject({
      status: "ok",
      approval: { approved: true },
    });
    expect(call()).not.toMatchObject({ approval: { auto: true } });

    await runtime.close();
  }
);

test("the shell is offered only while it is switched on", async () => {
  let on = true;
  const { faux, runtime, offered, done, ended } = setup({ on: () => on });
  const { id } = await runtime.create();

  faux.setResponses([done, done]);

  await runtime.send(id, { text: "Hello", context: "" });
  await ended(1);

  // The host builds the tools again as the user switches the shell off.
  on = false;
  await runtime.refreshTools();

  await runtime.send(id, { text: "Again", context: "" });
  await ended(2);

  expect(offered).toEqual([[AgentToolName.Bash], []]);

  await runtime.close();
});

sandboxed(
  "a sandboxed command reads the skills offered but nothing else of the home or the app's folders, and writes only in its own",
  async () => {
    const { runtime, output, ended, start } = setup({ sandbox: () => true });

    const id = await start(
      [
        `cat ${places.skill}/SKILL.md`,
        `cat ${places.home}/diary.txt`,
        `cat ${places.link}/diary.txt`,
        `cat ${places.app}/config.json`,
        `touch ${places.home}/made`,
        "touch made",
      ].join("; "),
      ApprovalMode.Bypass
    );

    await ended();

    expect(output()).toMatch(/^skill-body/);
    expect(output()).not.toMatch(/secret/);
    expect(output().match(/Operation not permitted/g)).toHaveLength(4);
    expect(await exists(join(places.home, "made"))).toBe(false);
    expect(await exists(join(directory, id, "made"))).toBe(true);

    await runtime.close();
  }
);

sandboxed(
  "a sandbox that failed to start is started again for the next command",
  async () => {
    const box = createSandbox({
      home: places.home,
      appFolders: [places.app],
    });

    closers.push(box.close);

    const wrap = () =>
      box.wrap(
        "true",
        { workspace: directory, readable: [], path: undefined },
        undefined
      );

    vi.spyOn(SandboxManager, "initialize").mockRejectedValueOnce(
      new Error("no port is free")
    );

    await expect(wrap()).rejects.toThrow("no port is free");
    await expect(wrap()).resolves.toContain("true");
  }
);

sandboxed(
  "a sandboxed command reaches no network, this computer included",
  async () => {
    const server = createServer((_request, response) => response.end("served"));

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    onTestFinished(() => void server.close());

    // SAFETY: a server listening on a TCP port has an address with a port.
    const { port } = server.address() as AddressInfo;
    const { runtime, output, ended, start } = setup({ sandbox: () => true });

    await start(
      [
        `curl -sS -m 5 http://127.0.0.1:${port}/`,
        `curl -sS -m 5 --noproxy '*' http://127.0.0.1:${port}/`,
      ].join("; "),
      ApprovalMode.Bypass
    );
    await ended();

    expect(output()).not.toMatch(/served/);

    await runtime.close();
  }
);

sandboxed(
  "a sandboxed command keeps its settings and temporary files in its own folder",
  async () => {
    const { runtime, call, output, ended, start } = setup({
      sandbox: () => true,
    });

    const id = await start(
      `printf '%s|%s|' "$HOME" "$TMPDIR"; mktemp "$TMPDIR/test.XXXXXX"`,
      ApprovalMode.Bypass
    );

    await ended();

    const folder = join(directory, id);

    expect(call()).toMatchObject({ status: "ok" });
    expect(output()).toMatch(
      new RegExp(`^${folder}\\|${folder}/\\.tmp\\|${folder}/\\.tmp/test\\.`)
    );

    await runtime.close();
  }
);

sandboxed(
  "a sandboxed command runs the tools on its PATH under the home with what they link to, but no link opens the app's folders",
  async () => {
    const bin = join(places.home, ".local", "bin");
    const tool = join(places.home, ".tools", "greet");

    await mkdir(join(tool, "bin"), { recursive: true });
    await mkdir(join(tool, "share"), { recursive: true });
    await mkdir(bin, { recursive: true });
    await writeFile(join(tool, "share", "greeting"), "hello");
    await writeFile(
      join(tool, "bin", "greet"),
      `#!/bin/sh\ncat "$(dirname "$(realpath "$0")")/../share/greeting"\n`,
      { mode: 0o755 }
    );
    await symlink(join(tool, "bin", "greet"), join(bin, "greet"));
    await symlink(join(places.app, "config.json"), join(bin, "config"));

    const { runtime, output, ended, start } = setup({
      sandbox: () => true,
      path: async () => `${bin}:${process.env.PATH}`,
    });

    await start(`greet; cat ${bin}/config`, ApprovalMode.Bypass);
    await ended();

    expect(output()).toMatch(/^hello/);
    expect(output()).not.toMatch(/secret/);
    expect(output()).toMatch(/Operation not permitted/);

    await runtime.close();
  }
);

sandboxed(
  "a sandboxed command can neither make nor write the temporary folder every sandbox-runtime embedder shares",
  async () => {
    const file = join("/tmp/claude", `solyx-shell-made-${process.pid}`);

    // Only a sandbox that fails to hold the command leaves it.
    onTestFinished(() => rm(file, { force: true }));

    const { runtime, call, ended, start } = setup({ sandbox: () => true });

    await start(`mkdir -p /tmp/claude && touch ${file}`, ApprovalMode.Bypass);
    await ended();

    expect(call()).toMatchObject({ status: "error" });
    expect(await exists("/tmp/claude/solyx-shell-test")).toBe(false);

    await runtime.close();
  }
);

sandboxed(
  "a sandboxed command reads nothing another embedder left in sandbox-runtime's shared temporary folder",
  async () => {
    const made = !(await exists("/tmp/claude"));
    const left = join("/tmp/claude", `solyx-shell-${process.pid}.txt`);

    onTestFinished(async () => {
      await rm(left, { force: true });

      // Another embedder may have put files of its own there since, which keep the folder.
      if (made) await rmdir("/tmp/claude").catch(() => undefined);
    });

    await mkdir("/tmp/claude", { recursive: true });
    await writeFile(left, "embedder-secret");

    const { runtime, call, output, ended, start } = setup({
      sandbox: () => true,
    });

    await start(`cat ${left}`, ApprovalMode.Bypass);
    await ended();

    expect(output()).not.toMatch(/embedder-secret/);
    expect(call()).toMatchObject({ status: "error" });

    await runtime.close();
  }
);

sandboxed(
  "a sandboxed command reads no other app's file in the system's temporary folders",
  async () => {
    const other = join("/tmp", `solyx-shell-other-${process.pid}.txt`);
    const otherVar = join("/var/tmp", `solyx-shell-other-${process.pid}.txt`);

    onTestFinished(async () => {
      await rm(other, { force: true });
      await rm(otherVar, { force: true });
    });

    await writeFile(other, "other-app-secret");
    await writeFile(otherVar, "other-app-secret");

    const { runtime, call, output, ended, start } = setup({
      sandbox: () => true,
    });

    // A shared skill links to `/var/tmp`, which must not open it again.
    await start(`cat ${other}; cat ${otherVar}`, ApprovalMode.Bypass);
    await ended();

    expect(output()).not.toMatch(/other-app-secret/);
    expect(call()).toMatchObject({ status: "error" });

    await runtime.close();
  }
);

supported(
  "with the sandbox switched off, a command runs with the user's access",
  async () => {
    const { runtime, call, output, ended, start } = setup();

    await start(`cat ${places.home}/diary.txt`, ApprovalMode.Bypass);
    await ended();

    expect(call()).toMatchObject({ status: "ok" });
    expect(output()).toBe("diary-secret");

    await runtime.close();
  }
);

supported("the prompt tells how commands run as the switch is", async () => {
  let sandbox = true;

  const { faux, runtime, prompts, done, ended } = setup({
    sandbox: () => sandbox,
  });

  const { id } = await runtime.create();

  faux.setResponses([done, done]);

  await runtime.send(id, { text: "Hello", context: "" });
  await ended(1);

  sandbox = false;

  await runtime.send(id, { text: "Again", context: "" });
  await ended(2);

  expect(prompts[0]).toMatch(/in a sandbox/);
  expect(prompts[1]).toMatch(/with their access to its files and the network/);

  await runtime.close();
});
