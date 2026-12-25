import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels, fauxAssistantMessage } from "@earendil-works/pi-ai";
import {
  AssistantEntry,
  UserEntry,
  createSession,
} from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import {
  afterEach,
  beforeEach,
  expect,
  onTestFinished,
  test,
  vi,
} from "vite-plus/test";

import { createAgentRuntime } from "@solyx/agent/runtime";
import { Market } from "@solyx/core/market";
import { ScheduleApproval, ScheduleKind } from "@solyx/core/schedule";
import type { ScheduleStore, ScheduledTask } from "@solyx/core/schedule";
import { openAgentStore } from "@solyx/db/agent";

import {
  convertConversations,
  startConversion,
} from "../src/modules/agent/conversion.ts";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-conversion-"));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

function memoryStore(): ScheduleStore {
  const tasks = new Map<string, ScheduledTask>();

  return {
    list: () => [...tasks.values()].map((task) => structuredClone(task)),
    get: (id) => structuredClone(tasks.get(id)),
    save: (task) => void tasks.set(task.id, structuredClone(task)),
    remove: (id) => void tasks.delete(id),
  };
}

const task = (id: string, sessionId: string | null): ScheduledTask => ({
  id,
  name: id,
  prompt: "Look",
  schedule: {
    kind: ScheduleKind.FixedTime,
    time: "08:30",
    tradingDaysOf: Market.TW,
  },
  timeZone: "Asia/Taipei",
  locale: "zh-TW",
  approval: ScheduleApproval.Auto,
  maxTurns: 50,
  enabled: true,
  createdAt: 0,
  updatedAt: 0,
  lastRun: { at: 1, sessionId, failure: null, changes: [] },
});

/** The app's file of conversations from before Motoko, holding `count` that each answered. */
async function oldFile(count: number) {
  const path = join(directory, "agent.sqlite");
  const session = createSession(await openNodeSqliteStorage(path));

  const ids = await session.commit(async (tx) => {
    const made: string[] = [];

    for (let index = 0; index < count; index++) {
      const { id } = await tx.createConversation({
        ownership: { kind: "ownerless" },
      });

      await tx.appendEntry(UserEntry, id, {
        model: [
          {
            role: "user",
            content: [{ type: "text", text: `Message ${index}` }],
            timestamp: 1,
          },
        ],
      });
      await tx.appendEntry(AssistantEntry, id, {
        model: [fauxAssistantMessage(`Reply ${index}`)],
      });
      made.push(String(id));
    }

    return made;
  }, BACKGROUND_CONTEXT);

  await session.close(BACKGROUND_CONTEXT);

  return { path, ids };
}

function setup() {
  const runtime = createAgentRuntime({
    host: openAgentStore(join(directory, "conversations.sqlite")).host,
    models: createModels(),
    model: async () => {
      throw new Error("No model in this test");
    },
    extensions: async () => [],
  });

  // The next test's runtime writes the same instance, which only one may hold.
  onTestFinished(() => runtime.close());

  const schedules = memoryStore();
  const workspaces = join(directory, "agent-workspaces");
  const progress = join(directory, "agent-conversion.json");

  const importConversations = vi.fn(
    (conversations: Parameters<typeof runtime.importConversations>[0]) =>
      runtime.importConversations(conversations)
  );

  return { runtime, schedules, workspaces, progress, importConversations };
}

async function folder(path: string, note: string) {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, "note.txt"), note);
}

test("old conversations become sessions, with their folders and scheduled tasks' last runs, and the old file goes", async () => {
  const { path, ids } = await oldFile(3);
  const [first = "", second = "", third = ""] = ids;
  const options = setup();
  const { schedules, workspaces } = options;

  for (const id of ids) await folder(join(workspaces, id), `folder of ${id}`);

  // A conversation deleted before kept its folder no longer; one left over goes with the move.
  await folder(join(workspaces, "999"), "left over");
  schedules.save(task("followed", second));
  schedules.save(task("gone", "777"));
  schedules.save(task("never", null));

  await expect(convertConversations({ file: path, ...options })).resolves.toBe(
    true
  );

  const sessions = await options.runtime.sessions();

  const byTitle = new Map(
    sessions.map((session) => [session.title, session.id])
  );

  const now = (index: number) => byTitle.get(`Message ${index}`) ?? "";

  expect(sessions).toHaveLength(3);

  for (const [index, id] of [first, second, third].entries()) {
    await expect(
      readFile(join(workspaces, now(index), "note.txt"), "utf8")
    ).resolves.toBe(`folder of ${id}`);
  }

  expect(existsSync(join(workspaces, "999"))).toBe(false);
  expect(existsSync(`${workspaces}.old`)).toBe(false);
  expect(schedules.get("followed")?.lastRun?.sessionId).toBe(now(1));
  expect(schedules.get("gone")?.lastRun?.sessionId).toBeNull();
  expect(schedules.get("never")?.lastRun?.sessionId).toBeNull();
  expect(existsSync(path)).toBe(false);
  expect(existsSync(options.progress)).toBe(false);

  // Nothing is left to convert at the next start.
  await expect(convertConversations({ file: path, ...options })).resolves.toBe(
    false
  );
  expect(options.importConversations).toHaveBeenCalledOnce();
});

test("a conversion cut off after its import goes on without importing again", async () => {
  const { path, ids } = await oldFile(2);
  const [first = "", second = ""] = ids;
  const options = setup();
  const { schedules, workspaces, progress } = options;

  // The import landed and the folders moved aside, then the app quit.
  await folder(join(`${workspaces}.old`, first), "first");
  await folder(join(`${workspaces}.old`, second), "second");
  schedules.save(task("followed", first));
  await writeFile(
    progress,
    JSON.stringify({
      sessionIds: { [first]: "10", [second]: first },
      lastRuns: { followed: first },
      folders: false,
      schedules: false,
    })
  );

  await expect(convertConversations({ file: path, ...options })).resolves.toBe(
    true
  );

  expect(options.importConversations).not.toHaveBeenCalled();
  await expect(
    readFile(join(workspaces, "10", "note.txt"), "utf8")
  ).resolves.toBe("first");
  await expect(
    readFile(join(workspaces, first, "note.txt"), "utf8")
  ).resolves.toBe("second");
  expect(schedules.get("followed")?.lastRun?.sessionId).toBe("10");
  expect(existsSync(path)).toBe(false);
});

test("a failed conversion holds back what waits on it, so the next start can still convert", async () => {
  const { path } = await oldFile(2);
  const { runtime, ...options } = setup();
  const onConverted = vi.fn();
  const report = vi.fn();

  const start = () =>
    startConversion({ file: path, ...options, onConverted, report });

  options.importConversations.mockRejectedValueOnce(new Error("disk full"));

  const failed = start();

  await expect(failed.then(() => runtime.create())).rejects.toThrow(
    "could not be carried over: disk full"
  );
  expect(report).toHaveBeenCalledTimes(1);
  expect(onConverted).not.toHaveBeenCalled();
  expect(existsSync(path)).toBe(true);

  await start();

  expect(onConverted).toHaveBeenCalledTimes(1);
  await expect(runtime.sessions()).resolves.toHaveLength(2);
});
