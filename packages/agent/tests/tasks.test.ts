import { emptySessionView } from "@chia1104/motoko-wire";
import type { Context } from "@earendil-works/chord/context";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { JsonValue } from "@earendil-works/chord/json";
import {
  contentText,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { defineExtension } from "@earendil-works/pi-durable";
import type {
  ToolExecutionApi,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { expect, test, vi } from "vite-plus/test";

import { ChangeKind } from "@solyx/core/changes";
import { Market } from "@solyx/core/market";
import { ScheduleApproval, ScheduleKind } from "@solyx/core/schedule";
import type { ScheduledTaskDraft } from "@solyx/core/schedule";
import type { ThemeWatch } from "@solyx/core/theme";

import { createTaskTools } from "../src/tasks.ts";
import type { ListedTask } from "../src/tasks.ts";
import { AgentToolName, ApprovalMode } from "../src/wire.ts";
import type { AgentSession } from "../src/wire.ts";

import { agentFixture } from "./fixtures/agent.ts";

type ToolArguments = Parameters<ToolRegistration["execute"]>[0];

const taipei = (time: string) => Date.parse(`${time}+08:00`);

const AT = taipei("2026-10-08T07:00:00");

const TSMC = { market: Market.TW, symbol: "2330" };

const OUTBREAK: ThemeWatch = {
  theme: {
    id: "outbreak",
    title: "Outbreak",
    thesis: "It could close ports.",
    queries: ["outbreak"],
    signposts: ["A port suspends operations."],
    listings: [],
    createdAt: 0,
    updatedAt: 0,
  },
  developments: [],
  latest: [],
  collectedAt: null,
  quietSince: 0,
  unread: 0,
};

const BRIEF = {
  name: "Morning brief",
  prompt: "/watchlist-upkeep",
  when: ScheduleKind.FixedTime,
  time: "08:30",
  tradingDaysOf: Market.TW,
};

function callApi(): ToolExecutionApi {
  const memos = new Map<string, JsonValue>();

  // SAFETY: the task tools read only the call's memo.
  return {
    conversationId: 7,
    callId: "call-1",
    async memo(name: string, candidate: JsonValue, _context: Context) {
      if (!memos.has(name)) memos.set(name, candidate);

      return memos.get(name);
    },
  } as ToolExecutionApi;
}

/** A conversation a task's run was started in, or one the user started when `task` is left out. */
function conversation(id: string, at: string, task?: string): AgentSession {
  return {
    id,
    title: "",
    status: "idle",
    createdAt: taipei(at),
    updatedAt: taipei(at),
    approvalMode: ApprovalMode.Auto,
    model: null,
    thinking: null,
    schedule: task === undefined ? null : { id: task, name: "Morning brief" },
  };
}

function setup(sessions: AgentSession[] = []) {
  const kept = new Map<string, ListedTask>();

  const save = vi.fn((id: string, draft: ScheduledTaskDraft) => {
    kept.set(id, {
      ...draft,
      id,
      createdAt: AT,
      updatedAt: AT,
      lastRun: null,
      nextRunAt: null,
      missedAt: null,
      running: false,
    });
  });

  const asked = vi.fn();
  const api = callApi();

  // The host's own run, which keeps a run it could not start as the task's last.
  const start = vi.fn(async (id: string) => {
    const task = kept.get(id);

    if (task) {
      kept.set(id, {
        ...task,
        lastRun: { at: AT, sessionId: "9", failure: null, changes: [] },
        running: true,
      });
    }
  });

  const { tools = [] } = createTaskTools({
    tasks: {
      list: async () => [...kept.values()],
      save,
      run: start,
      clock: () => ({ timeZone: "Asia/Taipei", locale: "zh-TW" }),
    },
    conversations: {
      sessions: async () => sessions,
      view: async () => emptySessionView(),
    },
    themes: { list: () => [OUTBREAK] },
  }).extension((tool, checks) => ({
    ...tool,
    async execute(params, toolApi, context) {
      const answer = await checks?.first?.(params, toolApi, context);

      if (answer) return answer;

      asked(params);

      return tool.execute(params, toolApi, context);
    },
  }));

  async function run(name: AgentToolName, params: ToolArguments) {
    const tool = tools.find((candidate) => candidate.name === name);

    if (!tool) throw new Error(`No tool ${name}`);

    const result = await tool.execute(params, api, BACKGROUND_CONTEXT);

    return { text: contentText(result.output ?? []), details: result.details };
  }

  return { run, kept, save, asked, start };
}

test("a task is kept on the user's clock and runs its calls as auto unless told otherwise, and the call's second run writes the same one", async () => {
  const { run, kept, asked } = setup();

  const first = await run(AgentToolName.SaveTask, BRIEF);
  const again = await run(AgentToolName.SaveTask, BRIEF);

  expect(first.text).toMatch(
    /^Kept task \w+, "Morning brief": runs at 08:30 Asia\/Taipei, on days TW trades\.$/
  );
  expect(again.details).toEqual(first.details);
  expect([...kept.values()]).toMatchObject([
    {
      name: "Morning brief",
      prompt: "/watchlist-upkeep",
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
    },
  ]);
  expect(asked).toHaveBeenCalledTimes(2);
});

test("a task takes the tool rounds its call sets, 50 unless it says, and none past what a task may", async () => {
  const { run, kept, asked } = setup();

  await run(AgentToolName.SaveTask, { ...BRIEF, maxTurns: 12 });

  expect([...kept.values()]).toMatchObject([{ maxTurns: 12 }]);

  await expect(
    run(AgentToolName.SaveTask, { ...BRIEF, maxTurns: 501 })
  ).rejects.toThrow();
  await expect(
    run(AgentToolName.SaveTask, { ...BRIEF, maxTurns: 0 })
  ).rejects.toThrow();
  expect(asked).toHaveBeenCalledOnce();
});

test("a task is written again under its id, switched off or set to wait on the changes it names", async () => {
  const { run, kept } = setup();

  await run(AgentToolName.SaveTask, BRIEF);

  const [id] = kept.keys();

  expect(
    await run(AgentToolName.SaveTask, {
      id,
      name: "Watch for changes",
      prompt: "Read what changed and say what it means.",
      when: ScheduleKind.OnChange,
      everyMinutes: 120,
      changeKinds: [ChangeKind.FalsifierMet, ChangeKind.SignpostMet],
      listings: [TSMC],
      themes: ["outbreak"],
      approval: ScheduleApproval.Ask,
      maxTurns: 50,
      enabled: false,
    })
  ).toMatchObject({
    text: `Wrote task ${id}, "Watch for changes": runs once news may state a report's falsifier or news may state a theme's signpost, of reports of TW 2330 and themes outbreak, at most every 120 minutes, switched off.`,
  });
  expect([...kept.values()]).toMatchObject([
    {
      id,
      schedule: {
        kind: ScheduleKind.OnChange,
        atMostEveryMinutes: 120,
        scope: {
          kinds: [ChangeKind.FalsifierMet, ChangeKind.SignpostMet],
          listings: [TSMC],
          themes: ["outbreak"],
        },
      },
      approval: ScheduleApproval.Ask,
      maxTurns: 50,
      enabled: false,
    },
  ]);

  const task = kept.get(id);

  if (!task) throw new Error("The task was not kept");

  kept.set(id, {
    ...task,
    lastRun: {
      at: taipei("2026-10-07T09:00:00"),
      sessionId: "12",
      failure: null,
      changes: [
        {
          kind: ChangeKind.FalsifierMet,
          symbol: TSMC,
          falsifier: "Monthly revenue falls year on year.",
        },
      ],
    },
  });

  expect((await run(AgentToolName.GetTasks, {})).text).toContain(
    'Last ran 2026-10-07 09:00.\nIt was started for:\n- TW 2330: news may state the falsifier "Monthly revenue falls year on year."'
  );
});

test("a task that waits on every change says so", async () => {
  const { run } = setup();

  expect(
    await run(AgentToolName.SaveTask, {
      ...BRIEF,
      when: ScheduleKind.OnChange,
      everyMinutes: 60,
    })
  ).toMatchObject({
    text: expect.stringContaining(
      "runs once news may state a report's falsifier or a report's event passed or news may state a theme's signpost, of reports of every listing the user holds and watches and every theme, at most every 60 minutes"
    ),
  });
});

test("a task that cannot be kept is refused before the user is asked", async () => {
  const { run, save, asked } = setup();

  await expect(
    run(AgentToolName.SaveTask, { ...BRIEF, id: "gone" })
  ).rejects.toThrow("No task has the id gone");
  await expect(
    run(AgentToolName.SaveTask, { ...BRIEF, time: undefined })
  ).rejects.toThrow("A fixed-time task needs time");
  await expect(
    run(AgentToolName.SaveTask, { ...BRIEF, when: ScheduleKind.Interval })
  ).rejects.toThrow("An interval task needs everyMinutes");
  // Shorter than a task may recur.
  await expect(
    run(AgentToolName.SaveTask, {
      ...BRIEF,
      when: ScheduleKind.Interval,
      everyMinutes: 5,
    })
  ).rejects.toThrow("schedule.everyMinutes");
  await expect(
    run(AgentToolName.SaveTask, {
      ...BRIEF,
      when: ScheduleKind.OnChange,
      everyMinutes: 60,
      themes: ["gone"],
    })
  ).rejects.toThrow("No theme has the id gone");
  await expect(
    run(AgentToolName.SaveTask, {
      ...BRIEF,
      when: ScheduleKind.OnChange,
      everyMinutes: 60,
      changeKinds: [],
    })
  ).rejects.toThrow();
  await expect(
    run(AgentToolName.SaveTask, {
      ...BRIEF,
      prompt:
        "Read the account with key sk-ant-api03-abcdefghijklmnopqrstuvwxyz.",
    })
  ).rejects.toThrow("never holds a key");

  expect(asked).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

test("tasks read with when they run, how their last run went and what they send", async () => {
  const { run, kept } = setup();

  expect((await run(AgentToolName.GetTasks, {})).text).toBe(
    "The user has no scheduled tasks yet."
  );

  await run(AgentToolName.SaveTask, BRIEF);

  const [id] = kept.keys();
  const task = kept.get(id);

  if (!task) throw new Error("The task was not kept");

  kept.set(id, {
    ...task,
    lastRun: {
      at: taipei("2026-10-07T08:30:00"),
      sessionId: "12",
      failure: null,
      changes: [],
    },
    nextRunAt: taipei("2026-10-08T08:30:00"),
    missedAt: null,
  });

  const { text, details } = await run(AgentToolName.GetTasks, {});

  expect(text.split("\n")).toEqual([
    `## Morning brief (id ${id})`,
    "Runs at 08:30 Asia/Taipei, on days TW trades; calls that must ask: auto; at most 50 tool rounds a run; switched on.",
    "Last ran 2026-10-07 08:30.",
    "Next run 2026-10-08 08:30 Asia/Taipei.",
    "Sends:",
    "/watchlist-upkeep",
  ]);
  expect(details).toEqual({ tasks: 1 });

  kept.set(id, {
    ...task,
    nextRunAt: null,
    missedAt: taipei("2026-10-07T08:30:00"),
  });

  expect((await run(AgentToolName.GetTasks, {})).text).toContain(
    "Never ran.\nMissed its run of 2026-10-07 08:30 Asia/Taipei, and any before it"
  );
});

const DRAFT: ScheduledTaskDraft = {
  name: "Morning brief",
  prompt: "/watchlist-upkeep",
  schedule: { kind: ScheduleKind.Interval, everyMinutes: 60 },
  timeZone: "Asia/Taipei",
  locale: "zh-TW",
  approval: ScheduleApproval.Auto,
  maxTurns: 50,
  enabled: true,
};

/** The task tools on the agent, whose scheduled runs leave conversations to read. */
async function withRuns() {
  const remove: ToolRegistration = {
    name: "remove",
    description: "remove",
    parameters: { type: "object", properties: {} },
    execute: async () => ({ output: [{ type: "text", text: "removed" }] }),
  };

  const task: ListedTask = {
    ...DRAFT,
    id: "brief",
    createdAt: AT,
    updatedAt: AT,
    lastRun: null,
    nextRunAt: null,
    missedAt: null,
    running: false,
  };

  const fixture = agentFixture({
    async extensions({ guard }) {
      const { tools = [] } = createTaskTools({
        tasks: {
          list: async () => [task],
          save: vi.fn(),
          run: vi.fn(),
          clock: () => ({ timeZone: "Asia/Taipei", locale: "zh-TW" }),
        },
        conversations: {
          sessions: () => fixture.runtime.sessions(),
          view: (sessionId) => fixture.runtime.view(sessionId),
        },
        themes: { list: () => [] },
      }).extension(guard);

      return {
        offered: [
          defineExtension({ name: "test", tools: [...tools, guard(remove)] }),
        ],
        deferred: [],
      };
    },
  });

  /** A run of the task, which answers as `replies` say. */
  async function ran(replies: AssistantMessage[], ends = true) {
    const { id } = await fixture.runtime.create(
      { model: null, thinking: null, approvalMode: ApprovalMode.Ask },
      { id: "brief", name: "Morning brief" }
    );

    const count = fixture.events.filter(
      (each) => each.type === "run:end"
    ).length;

    fixture.faux.setResponses(replies);
    await fixture.runtime.send(id, { text: "/watchlist-upkeep", context: "" });

    if (ends) await fixture.ended(count + 1);
    else await fixture.asked(id);

    return id;
  }

  /** What get_task_runs answers in a conversation of `schedule`'s, or one the user started. */
  async function read(
    args: Record<string, string | number>,
    schedule: { id: string; name: string } | null = null
  ) {
    let seen = "";

    const { id } = await fixture.runtime.create(undefined, schedule);

    const count = fixture.events.filter(
      (each) => each.type === "run:end"
    ).length;

    fixture.faux.setResponses([
      fauxAssistantMessage(fauxToolCall(AgentToolName.GetTaskRuns, args), {
        stopReason: "toolUse",
      }),
      (context) => {
        const result = context.messages.findLast(
          (message) => message.role === "toolResult"
        );

        seen = result?.role === "toolResult" ? contentText(result.content) : "";

        return fauxAssistantMessage("Read.");
      },
    ]);
    await fixture.runtime.send(id, { text: "How did it go?", context: "" });
    await fixture.ended(count + 1);

    return seen.split("\n");
  }

  return { ...fixture, ran, read };
}

const RUN_OF = /^## Run of \d{4}-\d{2}-\d{2} \d{2}:\d{2} Asia\/Taipei: /;

test("a task's runs read newest first, each with where it stands and the reply it closed with, without its canvases", async () => {
  const { runtime, ran, read } = await withRuns();

  await ran([fauxAssistantMessage("Reading the watchlist.")]);
  await ran([
    fauxAssistantMessage(
      [
        "台積電站上月線。",
        "",
        "```html",
        '<ol class="bars"><li style="--v: 3.1"><span>2330</span></li></ol>',
        "```",
        "",
        "其餘無變化。",
      ].join("\n")
    ),
  ]);
  await ran([
    fauxAssistantMessage([], {
      stopReason: "error",
      errorMessage: "The provider answered 529",
    }),
  ]);
  await ran(
    [
      fauxAssistantMessage(fauxToolCall("remove", {}), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Removed."),
    ],
    false
  );

  const lines = await read({ id: "brief", runs: 3 });

  expect(lines[0]).toBe(
    'Runs of task "Morning brief" (id brief), newest first. Each reply is what that run wrote then, not current data.'
  );
  expect(lines.slice(1).map((line) => line.replace(RUN_OF, "## "))).toEqual([
    "## still going, and waits for the user to allow a call",
    "It wrote no reply.",
    "## ended in an error: The provider answered 529",
    "It wrote no reply.",
    "## finished",
    "台積電站上月線。",
    "",
    "其餘無變化。",
  ]);

  await runtime.close();
});

test("a scheduled run reads the runs before it without naming its task", async () => {
  const { runtime, ran, read } = await withRuns();

  await ran([fauxAssistantMessage("昨日結論。")]);

  const lines = await read({}, { id: "brief", name: "Morning brief" });

  expect(lines.slice(1).map((line) => line.replace(RUN_OF, "## "))).toEqual([
    "## finished",
    "昨日結論。",
  ]);

  await runtime.close();
});

test("runs that cannot be read say why", async () => {
  const { run, save } = setup([conversation("7", "2026-10-08T08:30:00")]);

  await expect(run(AgentToolName.GetTaskRuns, {})).rejects.toThrow(
    "No task sent this conversation"
  );
  await expect(run(AgentToolName.GetTaskRuns, { id: "gone" })).rejects.toThrow(
    "No task has the id gone"
  );

  save("brief", {
    name: "Morning brief",
    prompt: "/watchlist-upkeep",
    schedule: { kind: ScheduleKind.Interval, everyMinutes: 60 },
    timeZone: "Asia/Taipei",
    locale: "zh-TW",
    approval: ScheduleApproval.Auto,
    maxTurns: 50,
    enabled: true,
  });

  expect((await run(AgentToolName.GetTaskRuns, { id: "brief" })).text).toBe(
    'Task "Morning brief" (id brief) has no run to read: none has started, or the user deleted their conversations.'
  );
});

test("a task's run starts once the user allows it, and one that could not start says why", async () => {
  // The call's own conversation is one the user started.
  const { run, save, asked, start, kept } = setup([
    conversation("7", "2026-10-08T07:00:00"),
  ]);

  save("brief", DRAFT);

  expect(await run(AgentToolName.RunTask, { id: "brief" })).toEqual({
    text: 'Started a run of "Morning brief" now, in a conversation of its own. It is under way; get_task_runs reads what it comes to.',
    details: { id: "brief" },
  });
  expect(asked).toHaveBeenCalledWith({ id: "brief" });
  expect(start).toHaveBeenCalledWith("brief");

  // Its run still goes, so another is refused before the user is asked.
  await expect(run(AgentToolName.RunTask, { id: "brief" })).rejects.toThrow(
    '"Morning brief" is still running'
  );
  expect(asked).toHaveBeenCalledOnce();

  const task = kept.get("brief");

  if (!task) throw new Error("The task is gone");

  kept.set("brief", { ...task, running: false });
  start.mockImplementationOnce(async (id) => {
    kept.set(id, {
      ...task,
      running: false,
      lastRun: {
        at: AT,
        sessionId: null,
        failure: "No model is set up",
        changes: [],
      },
    });
  });

  expect((await run(AgentToolName.RunTask, { id: "brief" })).text).toBe(
    'The run of "Morning brief" could not start: No model is set up'
  );
});

test("a run a task started starts none, and a task that is not there is refused, before the user is asked", async () => {
  const scheduled = setup([conversation("7", "2026-10-08T08:30:00", "brief")]);

  scheduled.save("brief", DRAFT);

  await expect(
    scheduled.run(AgentToolName.RunTask, { id: "brief" })
  ).rejects.toThrow("A run a task started cannot start one");

  const attended = setup([conversation("7", "2026-10-08T07:00:00")]);

  await expect(
    attended.run(AgentToolName.RunTask, { id: "gone" })
  ).rejects.toThrow("No task has the id gone");

  for (const { asked, start } of [scheduled, attended]) {
    expect(asked).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
  }
});
