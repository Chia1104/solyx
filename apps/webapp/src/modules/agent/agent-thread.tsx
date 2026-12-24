import { useLayoutEffect, useRef, useState } from "react";

import { useMotokoSession } from "@chia1104/motoko-client/react";
import { canContinue, isBusy } from "@chia1104/motoko-wire";
import type { MotokoSessionView, QueuedInput } from "@chia1104/motoko-wire";
import { ScrollShadow, Spinner } from "@heroui/react";
import { useTranslation } from "react-i18next";

import { LoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";

import { ActivityMark } from "./agent-activity.tsx";
import { UserMessage } from "./agent-message.tsx";
import { motoko } from "./agent-session.ts";
import { AgentTurn } from "./agent-turn.tsx";
import { threadTurns } from "./agent-turns.ts";
import type { Turn } from "./agent-turns.ts";

// Within this distance of the end, new content keeps the thread scrolled to it.
const PIN_THRESHOLD = 32;

export function EmptyThread() {
  const { t } = useTranslation();

  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-6 text-center">
      <p className="text-sm font-medium">{t("agent.empty-title")}</p>
      <p className="text-xs text-muted">{t("agent.empty-description")}</p>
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

/** Messages that wait for the run under way, each sent once the agent is free. */
function QueuedMessages({
  sessionId,
  queued,
}: {
  sessionId: string;
  queued: readonly QueuedInput[];
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1 opacity-60">
      {queued.map((input) => (
        <UserMessage
          key={input.submissionId}
          sessionId={sessionId}
          message={input}
        />
      ))}
      <p className="self-end text-xs text-muted">{t("agent.queued")}</p>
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
        <QueuedMessages sessionId={sessionId} queued={view.queued} />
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
