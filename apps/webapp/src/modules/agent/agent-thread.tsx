import { useLayoutEffect, useRef, useState } from "react";

import { useMotokoSession } from "@chia1104/motoko-client/react";
import { canContinue, isBusy } from "@chia1104/motoko-wire";
import type { MotokoSessionView, QueuedInput } from "@chia1104/motoko-wire";
import { ScrollShadow, Spinner } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { orpc } from "../../app/rpc.ts";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";

import { ActivityMark } from "./agent-activity.tsx";
import { TakeBackAction } from "./agent-message-actions.tsx";
import { UserMessage } from "./agent-message.tsx";
import { motoko } from "./agent-session.ts";
import { useAgentStore } from "./agent-store.ts";
import { AgentTurn } from "./agent-turn.tsx";
import { threadTurns } from "./agent-turns.ts";
import type { Turn } from "./agent-turns.ts";
import { takeBack } from "./taken-back.ts";

// Within this distance of the end, new content keeps the thread scrolled to it.
const PIN_THRESHOLD = 32;

export function EmptyThread() {
  const { t } = useTranslation();

  return (
    <div className="mx-auto flex h-full max-w-xs flex-col items-center justify-center gap-2 px-6 text-center">
      <svg
        aria-hidden
        viewBox="0 0 120 104"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="mb-2 w-28 shrink text-muted">
        <g transform="translate(4 29) skewY(-12)">
          <rect x="10" y="14" width="76" height="58" rx="7" opacity=".18" />
          <rect
            x="5"
            y="7"
            width="76"
            height="58"
            rx="7"
            className="fill-surface"
            strokeOpacity=".38"
          />
          <rect
            width="76"
            height="58"
            rx="7"
            className="fill-surface"
            strokeOpacity=".75"
          />
          <path d="M0 12h76M8 6h1m4 0h1m4 0h1" opacity=".55" />
          <path d="M9 43l11-8 7 4 13-16 10 8 8-7" />
          <path d="M9 50h51" opacity=".35" />
        </g>
        <g
          transform="translate(78 49) rotate(-9)"
          className="text-foreground/80">
          <circle r="21" className="fill-surface" />
          <path d="M-16 0a16 16 0 0 1 16-16" opacity=".4" />
          <path d="M-9 5v6m0-15v3m9-10v5m0 11v3m9-20v3m0 9v4" />
          <rect x="-11" y="-1" width="4" height="6" rx="1" />
          <rect x="-2" y="-6" width="4" height="11" rx="1" />
          <rect x="7" y="-9" width="4" height="9" rx="1" />
          <path d="M10 18l4 6m1-9 4 6M13 25l7-5 11 16a4.3 4.3 0 0 1-7 5Z" />
        </g>
      </svg>
      <p className="text-sm font-medium text-balance">
        {t("agent.empty-title")}
      </p>
      <p className="text-[0.8125rem] leading-5 text-pretty text-muted">
        {t("agent.empty-description")}
      </p>
    </div>
  );
}

/**
 * What a run with no turn of its own yet is doing, such as one resumed before the user wrote, or a
 * summary being written, which has no heading of its own.
 */
function RunActivity({ compacting }: { compacting: boolean }) {
  const { t } = useTranslation();

  return (
    <p
      data-activity
      className="flex min-h-5 items-center gap-2 text-xs text-muted">
      <ActivityMark>
        <Spinner size="sm" color="current" className="size-3" />
      </ActivityMark>
      {compacting ? t("agent.compacting") : t("agent.working")}
    </p>
  );
}

/** Why the model's request failed, while the run waits to send it again. */
function RetryNotice({ error }: { error: string }) {
  const { t } = useTranslation();

  return (
    <p role="status" className="text-xs text-muted">
      {t("agent.retrying", { error })}
    </p>
  );
}

/** Why the newest summary could not be written, so the messages stay as they are. */
function SummaryFailure({ error }: { error: string }) {
  const { t } = useTranslation();

  return (
    <p className="text-xs text-muted">
      {t("agent.notices.summary-failed", { error })}
    </p>
  );
}

/** When a waiting message is read: by the run going on, after it, or by the next one. */
function readWhen(queued: readonly QueuedInput[], running: boolean) {
  if (!running) return "agent.waiting.next-run";

  return queued.every(({ whenBusy }) => whenBusy === "steer")
    ? "agent.waiting.next-step"
    : "agent.waiting.after-run";
}

/** A message the agent has not read yet, which the user may take back. */
function QueuedMessage({
  sessionId,
  input,
}: {
  sessionId: string;
  input: QueuedInput;
}) {
  const { t } = useTranslation();
  const addTakenBack = useAgentStore((state) => state.addTakenBack);

  const withdraw = useMutation(
    orpc.agent.withdraw.mutationOptions({
      // One the agent read first stays in the thread, which its events show.
      onSuccess: (message) => addTakenBack(takeBack(message ? [message] : [])),
    })
  );

  return (
    <>
      <div className="opacity-60">
        <UserMessage
          sessionId={sessionId}
          message={input}
          action={
            <TakeBackAction
              isPending={withdraw.isPending}
              onPress={() =>
                withdraw.mutate({
                  id: sessionId,
                  submissionId: input.submissionId,
                })
              }
            />
          }
        />
      </div>
      {withdraw.error ? (
        <ErrorAlert
          title={t("agent.take-back-failed")}
          description={withdraw.error.message}
        />
      ) : null}
    </>
  );
}

/** The messages the agent has not read yet, and when it will. */
function QueuedMessages({
  sessionId,
  queued,
  running,
}: {
  sessionId: string;
  queued: readonly QueuedInput[];
  running: boolean;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1">
      {queued.map((input) => (
        <QueuedMessage
          key={input.submissionId}
          sessionId={sessionId}
          input={input}
        />
      ))}
      <p className="self-end text-xs text-muted opacity-60">
        {t(readWhen(queued, running))}
      </p>
    </div>
  );
}

/** The conversation's turns, the one the run works on live, and what else the run is doing. */
function ThreadTurns({
  sessionId,
  view,
}: {
  sessionId: string;
  view: MotokoSessionView;
}) {
  const turns = useRef<Turn[]>([]);

  turns.current = threadTurns(view.items, turns.current);

  const last = turns.current.at(-1);
  const running = view.status !== "idle";
  const continuable = canContinue(view);
  const compacting = view.compaction?.status === "running";

  return (
    <>
      {turns.current.map((turn) => (
        <AgentTurn
          key={turn.key}
          sessionId={sessionId}
          turn={turn}
          live={running && turn === last}
          continuable={continuable && turn === last}
        />
      ))}
      {view.compaction?.status === "failed" ? (
        <SummaryFailure error={view.compaction.error} />
      ) : null}
      {view.retrying === undefined ? null : (
        <RetryNotice error={view.retrying.error} />
      )}
      {compacting || (running && !last) ? (
        <RunActivity compacting={compacting} />
      ) : null}
      {view.queued ? (
        <QueuedMessages
          sessionId={sessionId}
          queued={view.queued}
          running={running}
        />
      ) : null}
    </>
  );
}

/** One conversation, followed from its start, kept scrolled to its end while the user reads there. */
function FollowedThread({
  sessionId,
  onRetry,
}: {
  sessionId: string;
  onRetry: () => void;
}) {
  const { view, status, error } = useMotokoSession(motoko, sessionId);
  const scroller = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);

  useLayoutEffect(() => {
    const element = scroller.current;

    if (element && pinned.current) element.scrollTop = element.scrollHeight;
  }, [view]);

  if (error) {
    return (
      <div className="p-4">
        <LoadError error={error} onRetry={onRetry} />
      </div>
    );
  }

  if (view.items.length === 0 && !isBusy(view) && !view.queued) {
    return status === "connecting" ? <LoadingState /> : <EmptyThread />;
  }

  return (
    <ScrollShadow
      ref={scroller}
      size={32}
      className="h-full"
      onScroll={(event) => {
        const element = event.currentTarget;

        pinned.current =
          element.scrollHeight - element.scrollTop - element.clientHeight <
          PIN_THRESHOLD;
      }}>
      {/* Messages stand apart; the rows the agent works through (`data-activity`) run together. */}
      <div className="flex flex-col p-4 [&>*+*]:mt-4 [&>[data-activity]+[data-activity]]:mt-1.5">
        <ThreadTurns sessionId={sessionId} view={view} />
      </div>
    </ScrollShadow>
  );
}

/** One conversation; a follow the backend ended is followed afresh once the user asks. */
export function AgentThread({ sessionId }: { sessionId: string }) {
  const [attempt, setAttempt] = useState(0);

  return (
    <FollowedThread
      key={attempt}
      sessionId={sessionId}
      onRetry={() => setAttempt((count) => count + 1)}
    />
  );
}
