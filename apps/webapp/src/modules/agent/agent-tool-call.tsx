import { useState } from "react";
import type { ReactNode } from "react";

import type {
  NestedApproval,
  ToolItem,
  ToolStatus,
} from "@chia1104/motoko-wire";
import {
  Button,
  Disclosure,
  Input,
  Spinner,
  TextField,
  cn,
} from "@heroui/react";
import {
  Cancel01Icon,
  Clock01Icon,
  MinusSignIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import * as z from "zod";

import {
  AgentToolName,
  allowStrategyArgumentsSchema,
  bashArgumentsSchema,
  changeSettingArgumentsSchema,
  changeWatchlistArgumentsSchema,
  forgetArgumentsSchema,
  readPageArgumentsSchema,
  rememberArgumentsSchema,
  runTaskArgumentsSchema,
  saveStrategyArgumentsSchema,
  saveTaskArgumentsSchema,
  saveThemeArgumentsSchema,
  runAnalysisDetailsSchema,
  scriptArgumentsSchema,
  taskSchedule,
} from "@solyx/agent/wire";
import type { SaveTaskArguments } from "@solyx/agent/wire";
import { MAX_COMMENT_LENGTH } from "@solyx/api/agent";
import { intervalSchema } from "@solyx/core/candles";
import {
  marketSchema,
  symbolKey,
  symbolRefSchema,
  symbolLabel,
} from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import { ScheduleKind, scheduleSchema } from "@solyx/core/schedule";
import type { ScheduledTaskDraft } from "@solyx/core/schedule";
import type { ThemeDraft } from "@solyx/core/theme";
import { isEnumValue } from "@solyx/utils/is";

import { useClock } from "../../app/clock.ts";
import { inWindow } from "../../app/device.ts";
import { client } from "../../app/rpc.ts";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { Icon } from "../../components/icon.tsx";
import { RanBacktests } from "../backtests/agent-bridge.tsx";
import { ListingName } from "../market/listing-name.tsx";
import { SectorMap } from "../market/sector-heat-map.tsx";
import { memoryQuery } from "../memory/memory-query.ts";
import { ProposalItem } from "../proposals/proposal-item.tsx";
import { proposalsQuery } from "../proposals/proposals-query.ts";
import { ForecastCard } from "../research/forecast-card.tsx";
import { useScopeText } from "../schedules/change-scope-fields.tsx";
import { schedulesQuery } from "../schedules/schedules-query.ts";
import { scheduleText } from "../schedules/timing-fields.tsx";
import { codeExecutionQuery } from "../settings/settings-query.ts";
import {
  StrategyChanges,
  StrategyDraftChanges,
  shortVersion,
} from "../strategies/strategy-changes.tsx";

import { ActivityMark } from "./agent-activity.tsx";
import { callCards } from "./agent-turns.ts";
import { MagiPanel } from "./magi-panel.tsx";
import { MagiVoting } from "./magi-voting.tsx";

/** Shorter than the overview's, since the pane is narrower and the reply follows. */
const SECTOR_MAP_HEIGHT = 240;

/** A call as a card asking the user shows it: the agent's own, or one its script made. */
type CallRequest = Pick<ToolItem, "toolCallId" | "toolName" | "args">;

/** Each status by its name in the catalog; a call parked on a reply is still running. */
const STATUS_NAMES = {
  drafting: "drafting",
  running: "running",
  awaiting_approval: "awaiting-approval",
  awaiting_reply: "running",
  ok: "ok",
  error: "error",
  aborted: "aborted",
} as const satisfies Record<ToolStatus, string>;

// Only the fields a row names; the model's arguments are not trusted to hold them.
const argumentsSchema = z.object({
  symbol: symbolRefSchema.optional(),
  interval: intervalSchema.optional(),
  order: z.object({ market: marketSchema, symbol: z.string() }).optional(),
  instrument: z.object({ market: marketSchema, symbol: z.string() }).optional(),
  name: z.string().optional(),
  query: z.string().optional(),
  url: z.string().optional(),
  description: z.string().optional(),
  setting: z.string().optional(),
  path: z.string().optional(),
});

/** What a call was about, by the first argument that names it. */
export function Subject({ tool }: { tool: Pick<ToolItem, "args"> }) {
  const { t } = useTranslation();
  const args = argumentsSchema.safeParse(tool.args).data;
  const listing = args?.symbol ?? args?.order ?? args?.instrument;

  if (listing) {
    const symbol = { market: listing.market, symbol: listing.symbol };

    return (
      <span className="flex min-w-0 items-center gap-1">
        <span className="shrink-0">{symbol.symbol}</span>
        <ListingName symbol={symbol} />
        {args?.interval ? (
          <span className="shrink-0">
            · {t(`chart.intervals.${args.interval}`)}
          </span>
        ) : null}
      </span>
    );
  }

  const text =
    args?.name ??
    args?.query ??
    args?.url ??
    args?.description ??
    args?.setting ??
    args?.path?.slice(args.path.lastIndexOf("/") + 1);

  return text ? <span className="min-w-0 truncate">{text}</span> : null;
}

/**
 * What a call does, in words for while it is written or runs, else in words that hold whether it
 * waits, failed or is done, which its mark says. A tool of an MCP server goes by its own name.
 */
export function toolLabel(
  t: TFunction,
  tool: Pick<ToolItem, "toolName" | "status" | "children">
) {
  const live =
    tool.status === "drafting" ||
    tool.status === "running" ||
    tool.status === "awaiting_reply";

  // Only what goes to the MAGI is handed to sub-agents.
  if (live && tool.children?.length) return t("magi.held");

  if (!isEnumValue(AgentToolName, tool.toolName)) {
    return live
      ? t("agent.work.calling", { name: tool.toolName })
      : tool.toolName;
  }

  return live
    ? t(`agent.doing.${tool.toolName}`)
    : t(`agent.tools.${tool.toolName}`);
}

function StatusIcon({ status }: { status: ToolStatus }) {
  switch (status) {
    case "drafting":
    case "running":
    case "awaiting_reply":
      return <Spinner size="sm" color="current" className="size-3" />;
    case "awaiting_approval":
      return <Icon icon={Clock01Icon} className="size-3" />;
    case "ok":
      return <Icon icon={Tick02Icon} className="size-3" />;
    case "error":
      return <Icon icon={Cancel01Icon} className="size-3" />;
    default:
      return <Icon icon={MinusSignIcon} className="size-3" />;
  }
}

/** The proposal the call made, as the queue shows it, so it can be confirmed where it was made. */
function ProposalCard({ id }: { id: string }) {
  const { data } = useQuery(proposalsQuery());
  const proposal = data?.find((candidate) => candidate.id === id);

  return proposal ? <ProposalItem proposal={proposal} /> : null;
}

/** A theme the agent asks to save, as the user reads it on the themes page. */
function themeText(theme: ThemeDraft) {
  return [
    theme.title,
    theme.thesis,
    ...theme.signposts.map((signpost) => `· ${signpost}`),
    theme.queries.join(" / "),
    ...theme.listings.map(
      ({ symbol, exposure }) => `${symbolLabel(symbol)}: ${exposure}`
    ),
  ].join("\n");
}

/** A task as the schedules list it: its name, when it runs and how it asks, any `notes`, then what it sends. */
function taskText(
  t: TFunction,
  scopeText: ReturnType<typeof useScopeText>,
  task: Pick<
    ScheduledTaskDraft,
    "name" | "schedule" | "timeZone" | "approval" | "prompt"
  >,
  notes: readonly string[]
) {
  const { schedule } = task;

  return [
    task.name,
    scheduleText(t, schedule, task.timeZone),
    ...(schedule.kind === ScheduleKind.OnChange
      ? [scopeText(schedule.scope)]
      : []),
    t(`settings.schedules.approvals.${task.approval}`),
    ...notes,
    "",
    task.prompt,
  ].join("\n");
}

/** What a task the agent writes is held to, and whether it starts switched off. */
function saveTaskNotes(
  t: TFunction,
  { maxToolCalls, maxRunCost, enabled }: SaveTaskArguments,
  limited: boolean
) {
  return [
    t("agent.approval.save-task-calls", { most: maxToolCalls }),
    ...(maxRunCost == null
      ? []
      : [t("agent.approval.save-task-cost", { cost: maxRunCost })]),
    ...(maxRunCost === null && limited
      ? [t("agent.approval.save-task-no-cost")]
      : []),
    ...(enabled ? [] : [t("agent.approval.save-task-off")]),
  ];
}

/** Listings the agent asks to add to or take off the watchlist, each by its name too. */
function WatchlistChange({
  add,
  remove,
}: {
  add: readonly SymbolRef[];
  remove: readonly SymbolRef[];
}) {
  return (
    <>
      {[
        ...add.map((symbol) => ({ sign: "+", symbol })),
        ...remove.map((symbol) => ({ sign: "−", symbol })),
      ].map(({ sign, symbol }) => (
        <span key={`${sign}${symbolKey(symbol)}`} className="flex gap-1">
          {sign} {symbol.market} {symbol.symbol}
          <ListingName symbol={symbol} />
        </span>
      ))}
    </>
  );
}

/**
 * What the card says a shell command reaches: a command runs with the user's access unless the
 * sandbox is on and can start, which only a window may read, so anywhere else it says so.
 */
function useShellDescription(enabled: boolean) {
  const { t } = useTranslation();

  const { data, isFetching } = useQuery({
    ...codeExecutionQuery(),
    enabled: enabled && inWindow,
  });

  // A settings change refetches it, and until then what it held may no longer hold.
  const sandboxed =
    !isFetching &&
    data?.sandbox.supported === true &&
    data.sandbox.enabled &&
    data.sandbox.problems.length === 0;

  return t(
    sandboxed
      ? "agent.approval.shell-description"
      : "agent.approval.shell-description-unsandboxed"
  );
}

/** What a call that waits for the user says it would do. */
interface ApprovalRequest {
  description: string;
  body: ReactNode;
  /** What to read before allowing it, such as what it changes in a strategy's files. */
  review?: ReactNode;
}

/**
 * What a call that waits for the user is about to do: a sentence saying so, and what it sends as
 * the user would read it. Arguments that do not parse are shown as sent.
 */
function useApprovalRequest(tool: CallRequest): ApprovalRequest {
  const { t } = useTranslation();
  const { timeZone } = useClock();
  const scopeText = useScopeText();

  // Forgetting names a memory by its id, which the card shows by its description.
  const memories = useQuery({
    ...memoryQuery(),
    enabled: tool.toolName === AgentToolName.Forget,
  });

  // The call names a task by its id, which the card shows as the user wrote it, or tells what
  // writing it again takes off.
  const tasks = useQuery({
    ...schedulesQuery(),
    enabled:
      tool.toolName === AgentToolName.RunTask ||
      tool.toolName === AgentToolName.SaveTask,
  });

  const shellDescription = useShellDescription(
    tool.toolName === AgentToolName.Bash
  );

  const asSent: ApprovalRequest = {
    description: t("agent.approval.description", { tool: tool.toolName }),
    body: JSON.stringify(tool.args, null, 2),
  };

  /** What `request` makes of the arguments, or them as sent where they do not parse or it makes nothing of them. */
  function asked<Args>(
    schema: z.ZodType<Args>,
    request: (args: Args) => ApprovalRequest | undefined
  ): ApprovalRequest {
    const parsed = schema.safeParse(tool.args);

    return (parsed.success ? request(parsed.data) : undefined) ?? asSent;
  }

  switch (tool.toolName) {
    case AgentToolName.Bash:
      return asked(bashArgumentsSchema, ({ command }) => ({
        description: shellDescription,
        body: command,
      }));

    case AgentToolName.ReadPage:
      return asked(readPageArgumentsSchema, ({ url }) => ({
        description: t("agent.approval.read-page-description"),
        body: url,
      }));

    case AgentToolName.ChangeSetting:
      return asked(changeSettingArgumentsSchema, ({ setting, value }) => ({
        description: t("agent.approval.change-setting-description"),
        body: `${setting} → ${value}`,
      }));

    case AgentToolName.SaveTheme:
      return asked(saveThemeArgumentsSchema, (theme) => ({
        description: t("agent.approval.save-theme-description"),
        body: themeText(theme),
      }));

    case AgentToolName.SaveTask:
      return asked(saveTaskArgumentsSchema, (task) => {
        // A part the kind needs may be missing, which the call is refused for before it asks.
        const schedule = scheduleSchema.safeParse(taskSchedule(task)).data;

        // A task written again counts as limited until the tasks read say it is not.
        const limited =
          task.id !== undefined &&
          tasks.data?.find((each) => each.id === task.id)?.maxRunCost !== null;

        return (
          schedule && {
            description: t("agent.approval.save-task-description"),
            body: taskText(
              t,
              scopeText,
              { ...task, schedule, timeZone },
              saveTaskNotes(t, task, limited)
            ),
          }
        );
      });

    case AgentToolName.RunTask:
      return asked(runTaskArgumentsSchema, ({ id }) => {
        const due = tasks.data?.find((each) => each.id === id);

        return {
          description: t("agent.approval.run-task-description"),
          body: due ? taskText(t, scopeText, due, []) : id,
        };
      });

    case AgentToolName.ChangeWatchlist:
      return asked(changeWatchlistArgumentsSchema, ({ add, remove }) => ({
        description: t("agent.approval.change-watchlist-description"),
        body: <WatchlistChange add={add} remove={remove} />,
      }));

    case AgentToolName.AllowStrategy:
      return asked(allowStrategyArgumentsSchema, ({ name, version }) => ({
        description: t("agent.approval.allow-strategy-description", { name }),
        body: `${name} · ${shortVersion(version)}`,
        review: <StrategyChanges name={name} version={version} />,
      }));

    case AgentToolName.SaveStrategy:
      return asked(saveStrategyArgumentsSchema, (saving) => ({
        description: t(
          saving.version
            ? "agent.approval.save-strategy-change-description"
            : "agent.approval.save-strategy-description",
          { name: saving.name }
        ),
        body: saving.version
          ? `${saving.name} · ${shortVersion(saving.version)}`
          : saving.name,
        review: <StrategyDraftChanges saving={saving} />,
      }));

    case AgentToolName.Remember:
      return asked(rememberArgumentsSchema, ({ description, body }) => ({
        description: t("agent.approval.remember-description"),
        body: [description, body].filter(Boolean).join("\n\n"),
      }));

    case AgentToolName.Forget:
      return asked(forgetArgumentsSchema, ({ id }) => ({
        description: t("agent.approval.forget-description"),
        body:
          memories.data?.find((memory) => memory.id === id)?.description ?? id,
      }));

    default:
      return asSent;
  }
}

/** Shows the arguments a pending call would send. */
function ApprovalCard({
  sessionId,
  tool,
}: {
  sessionId: string;
  tool: CallRequest;
}) {
  const { t } = useTranslation();
  const { description, body, review } = useApprovalRequest(tool);
  const [reason, setReason] = useState("");

  const answer = useMutation({
    mutationFn: (approved: boolean) =>
      client.agent.approve({
        id: sessionId,
        toolCallId: tool.toolCallId,
        approved,
        comment: approved ? undefined : reason.trim() || undefined,
      }),
  });

  return (
    <div className="flex flex-col gap-2 rounded-sm border border-separator p-3">
      <p className="text-sm font-medium">{t("agent.approval.title")}</p>
      <p className="text-xs text-muted">{description}</p>
      <pre className="max-h-40 overflow-auto rounded-sm bg-surface-secondary p-2 font-mono text-xs whitespace-pre-wrap">
        {body}
      </pre>
      {review}
      {inWindow ? (
        <TextField
          aria-label={t("agent.approval.reason")}
          value={reason}
          onChange={setReason}
          isDisabled={answer.isPending}
          maxLength={MAX_COMMENT_LENGTH}>
          <Input
            placeholder={t("agent.approval.reason")}
            autoComplete="off"
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) {
                return;
              }

              event.preventDefault();

              if (reason.trim()) answer.mutate(false);
            }}
          />
        </TextField>
      ) : null}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          isPending={answer.isPending && answer.variables}
          // A reason is only read where the call is declined, so allowing it would lose what was written.
          isDisabled={answer.isPending || !inWindow || reason.trim() !== ""}
          onPress={() => answer.mutate(true)}>
          {t("agent.approval.allow")}
        </Button>
        <Button
          size="sm"
          variant="tertiary"
          isPending={answer.isPending && !answer.variables}
          isDisabled={answer.isPending || !inWindow}
          onPress={() => answer.mutate(false)}>
          {t("agent.approval.deny")}
        </Button>
      </div>
      {inWindow ? null : (
        <p className="text-xs text-muted">{t("devices.answer-on-computer")}</p>
      )}
      {answer.error ? (
        <ErrorAlert
          title={t("agent.approval.failed")}
          description={answer.error.message}
        />
      ) : null}
    </div>
  );
}

/** What a call ran and what it printed, folded away so the numbers can be checked. */
function CodeCard({
  label,
  code,
  output,
}: {
  label: string;
  code: string;
  output?: string;
}) {
  const { t } = useTranslation();

  return (
    <Disclosure className="pl-5.5">
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex min-h-5 items-center gap-2 text-xs text-muted">
          {label}
          <Disclosure.Indicator className="size-3" />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <div className="flex flex-col gap-1.5 pt-1">
          <pre className="max-h-80 overflow-auto rounded-sm bg-surface-secondary p-2 font-mono text-xs whitespace-pre-wrap">
            {code}
          </pre>
          {output ? (
            <>
              <p className="text-xs text-muted">{t("agent.analysis.output")}</p>
              <pre className="max-h-80 overflow-auto rounded-sm bg-surface-secondary p-2 font-mono text-xs whitespace-pre-wrap">
                {output}
              </pre>
            </>
          ) : null}
        </div>
      </Disclosure.Content>
    </Disclosure>
  );
}

/**
 * A script the agent wrote with what it printed, and the single backtests an analysis ran. A
 * code mode script's output shows only while it runs.
 */
function ScriptCard({ tool }: { tool: ToolItem }) {
  const { t } = useTranslation();
  const code = scriptArgumentsSchema.safeParse(tool.args).data?.code;

  const details =
    tool.toolName === AgentToolName.RunAnalysis
      ? runAnalysisDetailsSchema.safeParse(tool.details).data
      : undefined;

  if (!code) return null;

  return (
    <>
      <CodeCard
        label={t("agent.analysis.code")}
        code={code}
        output={details ? details.output : tool.progress}
      />
      {details?.backtests ? (
        <RanBacktests backtests={details.backtests} />
      ) : null}
    </>
  );
}

/** The script or command behind a call, for the tools that run one, with what a command prints while it runs. */
function RanCode({ tool }: { tool: ToolItem }) {
  const { t } = useTranslation();

  if (
    tool.toolName === AgentToolName.RunAnalysis ||
    tool.toolName === AgentToolName.Codemode
  ) {
    return <ScriptCard tool={tool} />;
  }

  // While it waits for the user, the approval card shows the command instead.
  if (
    tool.toolName === AgentToolName.Bash &&
    tool.status !== "awaiting_approval"
  ) {
    const command = bashArgumentsSchema.safeParse(tool.args).data?.command;

    return command ? (
      <CodeCard
        label={t("agent.analysis.command")}
        code={command}
        output={tool.progress}
      />
    ) : null;
  }

  return null;
}

/** Why a call ran unasked in a conversation set to auto, by what its tool's check goes by. */
function autoAllowedLabel(toolName: string) {
  if (toolName === AgentToolName.ReadPage) {
    return "agent.approval.auto-allowed-found";
  }

  return toolName === AgentToolName.Remember
    ? "agent.approval.auto-allowed-memory"
    : "agent.approval.auto-allowed";
}

/** A call's row: how it stands, what it does and what about, and whether it ran unasked. */
function CallRow({
  tool,
  auto,
}: {
  tool: Pick<ToolItem, "toolName" | "status" | "args" | "children">;
  auto: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex min-h-5 items-center gap-2 text-xs text-muted">
      <ActivityMark className={cn(tool.status === "error" && "text-danger")}>
        <StatusIcon status={tool.status} />
      </ActivityMark>
      <span className="shrink-0 text-foreground">{toolLabel(t, tool)}</span>
      <Subject tool={tool} />
      {auto ? (
        <span className="shrink-0">· {t(autoAllowedLabel(tool.toolName))}</span>
      ) : null}
      <span className="sr-only">
        {t(`agent.tool-status.${STATUS_NAMES[tool.status]}`)}
      </span>
    </div>
  );
}

/**
 * A call a script made that asked the user, under the script, in line with its name: waiting
 * with its card, running once allowed or failed once refused, until the script ends.
 */
function ScriptQuestion({
  sessionId,
  question,
}: {
  sessionId: string;
  question: NestedApproval;
}) {
  const { approval } = question;

  let status: ToolStatus = "awaiting_approval";

  if (approval) status = approval.approved ? "running" : "error";

  return (
    <div data-activity className="flex flex-col gap-1.5 pl-5.5">
      <CallRow tool={{ ...question, status }} auto={approval?.auto === true} />
      {approval ? null : <ApprovalCard sessionId={sessionId} tool={question} />}
    </div>
  );
}

export function AgentToolCall({
  sessionId,
  tool,
}: {
  sessionId: string;
  tool: ToolItem;
}) {
  const { vote, proposal, forecast, sectors } = callCards(tool);
  const [watched, setWatched] = useState(vote);

  // The vote as it was last watched, which stays the board's until the forecast that keeps it is read.
  if (vote && !watched) setWatched(vote);

  return (
    <div data-activity className="flex flex-col gap-1.5">
      <CallRow tool={tool} auto={tool.approval?.auto === true} />
      {tool.error ? (
        <p className="pl-5.5 text-xs text-danger">{tool.error}</p>
      ) : null}
      {tool.status === "awaiting_approval" ? (
        <ApprovalCard sessionId={sessionId} tool={tool} />
      ) : null}
      <RanCode tool={tool} />
      {tool.nestedApprovals?.map((question) => (
        <ScriptQuestion
          key={question.toolCallId}
          sessionId={sessionId}
          question={question}
        />
      ))}
      {vote ? <MagiVoting vote={vote} /> : null}
      {proposal?.proposalId ? <ProposalCard id={proposal.proposalId} /> : null}
      {proposal?.council ? <MagiPanel council={proposal.council} /> : null}
      {forecast?.forecastId ? (
        <ForecastCard
          symbol={forecast.symbol}
          id={forecast.forecastId}
          fallback={watched ? <MagiVoting vote={watched} /> : null}
        />
      ) : null}
      {sectors ? (
        <SectorMap
          market={sectors.market}
          sectors={sectors.sectors}
          height={SECTOR_MAP_HEIGHT}
        />
      ) : null}
    </div>
  );
}
