import { useState } from "react";

import {
  Button,
  ListLayout,
  Popover,
  ScrollShadow,
  Virtualizer,
} from "@heroui/react";
import {
  Add01Icon,
  Delete02Icon,
  Layers01Icon,
} from "@hugeicons/core-free-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GridList, GridListItem } from "react-aria-components";
import { useTranslation } from "react-i18next";

import type { AgentSession } from "@solyx/agent/wire";

import { useClock } from "../../app/clock.ts";
import { orpc } from "../../app/rpc.ts";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { EnumToggle } from "../../components/enum-toggle.tsx";
import { Icon } from "../../components/icon.tsx";

import { agentSessionsQuery } from "./agent-query.ts";
import { useAgentStore } from "./agent-store.ts";

/** Asks before a conversation is erased, naming it so it cannot be taken for another. */
function DeleteSessionDialog({
  session,
  isOpen,
  openId,
  onClose,
}: {
  session: AgentSession | null;
  isOpen: boolean;
  /** The conversation on screen, which a new one replaces once it is deleted. */
  openId: string | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const select = useAgentStore((state) => state.select);

  const remove = useMutation(
    orpc.agent.deleteSession.mutationOptions({
      onSuccess: (_result, id) => {
        if (id === openId) select(null);

        onClose();
      },
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: orpc.agent.sessions.key() }),
    })
  );

  return (
    <ConfirmDialog
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (open) return;

        remove.reset();
        onClose();
      }}
      title={t("agent.delete-title")}
      confirmLabel={t("agent.delete")}
      isPending={remove.isPending}
      error={remove.error}
      errorTitle={t("agent.delete-failed")}
      onConfirm={() => {
        if (session) remove.mutate(session.id);
      }}>
      <p className="truncate rounded-sm bg-surface-secondary px-3 py-2 text-sm font-medium text-foreground">
        {session?.title || t("agent.untitled")}
      </p>
      <p className="text-sm text-muted">{t("agent.delete-description")}</p>
    </ConfirmDialog>
  );
}

/** Who started a conversation: the user, or a scheduled task in their place. */
const Origin = {
  User: "user",
  Schedule: "schedule",
} as const;

type Origin = (typeof Origin)[keyof typeof Origin];

const originOf = ({ schedule }: AgentSession) =>
  schedule === null ? Origin.User : Origin.Schedule;

/** Earlier conversations to switch to or delete, and starting a new one. */
export function AgentSessionControls({
  sessionId,
}: {
  sessionId: string | null;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  const select = useAgentStore((state) => state.select);
  const { data: sessions = [] } = useQuery(agentSessionsQuery());
  const [listOpen, setListOpen] = useState(false);
  const [picked, setPicked] = useState<Origin | null>(null);
  // Kept after the dialog closes, so it still names the conversation while it fades out.
  const [target, setTarget] = useState<AgentSession | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Scheduled runs pile up, so they are listed apart; the list opens on the side of the conversation on screen.
  const mixed = sessions.some(({ schedule }) => schedule !== null);
  const open = sessions.find(({ id }) => id === sessionId);
  const origin = picked ?? (open ? originOf(open) : Origin.User);

  const listed = mixed
    ? sessions.filter((session) => originOf(session) === origin)
    : sessions;

  const showList = (next: boolean) => {
    setListOpen(next);
    setPicked(null);
  };

  return (
    <div className="ml-auto flex items-center gap-1">
      <Popover isOpen={listOpen} onOpenChange={showList}>
        <Button
          isIconOnly
          size="sm"
          variant="ghost"
          aria-label={t("agent.conversations")}
          isDisabled={sessions.length === 0}>
          <Icon icon={Layers01Icon} />
        </Button>
        <Popover.Content placement="bottom end" className="w-72">
          <Popover.Dialog className="flex flex-col p-1">
            <Popover.Heading className="px-2 pt-1 pb-1.5 text-xs text-muted">
              {t("agent.conversations")}
            </Popover.Heading>
            {mixed ? (
              <EnumToggle
                words
                aria-label={t("agent.origin")}
                options={Object.values(Origin)}
                value={origin}
                labelOf={(each) => t(`agent.origins.${each}`)}
                onChange={setPicked}
                className="mx-1 mb-1"
              />
            ) : null}
            {listed.length === 0 ? (
              <p className="px-2 py-2 text-xs text-muted">
                {t("agent.origin-none")}
              </p>
            ) : null}
            <ScrollShadow size={24} className="max-h-80">
              {/* Every scheduled run opens a conversation, so the list grows without end. */}
              <Virtualizer
                layout={ListLayout}
                layoutOptions={{ estimatedRowSize: 48, gap: 2 }}>
                <GridList
                  aria-label={t("agent.conversations")}
                  items={listed}
                  className="outline-none"
                  onAction={(key) => {
                    select(String(key));
                    setListOpen(false);
                  }}>
                  {(session) => {
                    const title = session.title || t("agent.untitled");

                    return (
                      <GridListItem
                        textValue={title}
                        data-open={session.id === sessionId || undefined}
                        className="group/row relative flex cursor-default flex-col rounded-sm py-1.5 pr-9 pl-2 outline-none data-focus-visible:bg-default data-hovered:bg-default data-open:bg-default">
                        <span className="truncate text-sm">{title}</span>
                        <span className="flex min-w-0 gap-1.5 text-xs text-muted">
                          <time
                            dateTime={new Date(session.updatedAt).toISOString()}
                            title={clock.fullTime(session.updatedAt)}
                            className="shrink-0 tabular-nums">
                            {clock.time(session.updatedAt)}
                          </time>
                          {session.schedule ? (
                            <span className="truncate">
                              ·{" "}
                              {t("agent.scheduled", {
                                name: session.schedule.name,
                              })}
                            </span>
                          ) : null}
                        </span>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label={t("agent.delete-named", { title })}
                          className="absolute top-1/2 right-1 -translate-y-1/2 text-muted opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
                          onPress={() => {
                            setListOpen(false);
                            setTarget(session);
                            setConfirming(true);
                          }}>
                          <Icon icon={Delete02Icon} className="size-3.5" />
                        </Button>
                      </GridListItem>
                    );
                  }}
                </GridList>
              </Virtualizer>
            </ScrollShadow>
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
      <Button
        isIconOnly
        size="sm"
        variant="ghost"
        aria-label={t("agent.new-chat")}
        onPress={() => select(null)}>
        <Icon icon={Add01Icon} />
      </Button>
      <DeleteSessionDialog
        session={target}
        isOpen={confirming}
        openId={sessionId}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}
