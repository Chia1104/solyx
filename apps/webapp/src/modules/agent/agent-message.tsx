import type { ReactNode } from "react";

import type { MessageItem } from "@chia1104/motoko-wire";
import { Disclosure, Spinner, cn } from "@heroui/react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { useTranslation } from "react-i18next";

import { messageDetailsSchema } from "@solyx/agent/attachment";

import { useClock } from "../../app/clock.ts";
import { Expandable } from "../../components/expandable.tsx";
import { Icon } from "../../components/icon.tsx";

import { ActivityMark } from "./agent-activity.tsx";
import { AgentMarkdown } from "./agent-markdown.tsx";
import { CopyAction, EditAction } from "./agent-message-actions.tsx";
import { ReplyUsageMark } from "./agent-usage.tsx";
import { MessageText } from "./message-text.tsx";
import { SentAttachments } from "./sent-attachments.tsx";

// Taller messages fold down to this until the user opens them.
const USER_MESSAGE_MAX_HEIGHT = 240;

/** When a message was sent, and its actions, which show while the pointer or focus is on it, and always on a touch screen. */
function MessageMeta({
  at,
  text,
  end = false,
  children,
}: {
  at?: number;
  text: string;
  /** Under a message on the right, the time keeps to the outer edge. */
  end?: boolean;
  children?: ReactNode;
}) {
  const clock = useClock();

  return (
    <div
      className={cn(
        "flex h-6 items-center gap-1 text-xs text-muted",
        end && "flex-row-reverse"
      )}>
      {at === undefined ? null : (
        <time
          dateTime={new Date(at).toISOString()}
          title={clock.fullTime(at)}
          className="tabular-nums">
          {clock.time(at)}
        </time>
      )}
      <span className="flex items-center opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
        <CopyAction text={text} />
        {children}
      </span>
    </div>
  );
}

export function UserMessage({
  sessionId,
  message,
  action,
}: {
  sessionId: string;
  message: Pick<MessageItem, "text" | "images" | "details" | "at">;
  /** What the user may do with it besides copying it, in place of writing it anew. */
  action?: ReactNode;
}) {
  const attachments =
    messageDetailsSchema.safeParse(message.details).data?.attachments ?? [];

  return (
    <div className="group/message flex flex-col items-end gap-1">
      {attachments.length > 0 ? (
        <SentAttachments
          sessionId={sessionId}
          attachments={attachments}
          images={message.images ?? []}
        />
      ) : null}
      <Expandable
        maxHeight={USER_MESSAGE_MAX_HEIGHT}
        className="max-w-[85%] rounded-sm bg-surface-secondary px-3 py-2 text-sm leading-6">
        <p className="whitespace-pre-wrap">
          <MessageText text={message.text} />
        </p>
      </Expandable>
      <MessageMeta at={message.at} text={message.text} end>
        {action ?? <EditAction text={message.text} />}
      </MessageMeta>
    </div>
  );
}

/** A reply's thinking, folded away; it opens by itself only while nothing else of the reply has streamed. */
export function AgentThinking({ message }: { message: MessageItem }) {
  const { t } = useTranslation();
  const live = message.streaming && !message.text;

  return (
    <Disclosure
      key={live ? "live" : "done"}
      defaultExpanded={live}
      data-activity>
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex min-h-5 items-center gap-2 text-xs text-muted">
          <ActivityMark>
            {live ? (
              <Spinner size="sm" color="current" className="size-3" />
            ) : (
              <Icon icon={Tick02Icon} className="size-3" />
            )}
          </ActivityMark>
          {live ? t("agent.thinking") : t("agent.thought")}
          <Disclosure.Indicator className="size-3" />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <div className="flex gap-2 pt-1">
          <span aria-hidden className="flex w-3.5 shrink-0 justify-center">
            <span className="border-l border-border" />
          </span>
          <p className="min-w-0 text-xs leading-relaxed whitespace-pre-wrap text-muted">
            {message.thinking}
          </p>
        </div>
      </Disclosure.Content>
    </Disclosure>
  );
}

/**
 * What a reply says, with when it was sent and what it cost once it ends; its thinking shows apart.
 * Said between calls, it is part of the work and goes without them.
 */
export function AssistantReply({
  message,
  between = false,
}: {
  message: MessageItem;
  between?: boolean;
}) {
  return (
    <div className="group/message flex flex-col gap-1">
      <AgentMarkdown text={message.text} streaming={message.streaming} />
      {message.streaming || between ? null : (
        <MessageMeta at={message.at} text={message.text}>
          {message.usage ? <ReplyUsageMark usage={message.usage} /> : null}
        </MessageMeta>
      )}
    </div>
  );
}
