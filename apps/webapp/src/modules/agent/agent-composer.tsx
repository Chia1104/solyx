import { useEffect, useRef, useState } from "react";
import type { ComponentProps, KeyboardEvent, RefObject } from "react";

import { isBusy } from "@chia1104/motoko-wire";
import type { MotokoSessionView } from "@chia1104/motoko-wire";
import { Button, Form, TextArea, TextField } from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowUp02Icon, StopIcon } from "@hugeicons/core-free-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  Autocomplete,
  DIRECTORY_DRAG_TYPE,
  DropZone,
} from "react-aria-components";
import { Controller, useForm, useWatch } from "react-hook-form";
import type { UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import * as z from "zod";

import { AttachmentImageType, PDF_TYPE } from "@solyx/agent/attachment";
import type { AgentModelPick, AgentModelRef } from "@solyx/agent/providers";
import { AgentCommand, ApprovalMode, messageCommand } from "@solyx/agent/wire";
import type { AgentSession } from "@solyx/agent/wire";
import { ScreenKind } from "@solyx/api/agent";
import type { AgentScreen } from "@solyx/api/agent";
import type { AgentModelOption } from "@solyx/api/settings";
import { SettingsSection } from "@solyx/api/settings-section";
import { isExternalSession, pickedAgent } from "@solyx/core/external-agent";
import { symbolKey } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";

import { currentTimeZone } from "../../app/clock.ts";
import { inWindow } from "../../app/device.ts";
import { currentLocale } from "../../app/i18n.ts";
import { client, orpc } from "../../app/rpc.ts";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { Icon } from "../../components/icon.tsx";
import { listingName } from "../market/listing-name.tsx";
import { listingQuery } from "../market/listing-query.ts";
import {
  agentSettingsQuery,
  externalAgentsQuery,
  isModelReady,
  modelOption,
} from "../settings/settings-query.ts";
import type { OfferedModels } from "../settings/settings-query.ts";

import { ApprovalModeMenu } from "./agent-approval-mode.tsx";
import { AgentModelPicker } from "./agent-model-picker.tsx";
import { agentSessionsQuery, contextTokensQuery } from "./agent-query.ts";
import {
  CompactionOutcome,
  compactSession,
  useSessionView,
} from "./agent-session.ts";
import { useAgentStore } from "./agent-store.ts";
import { ContextMeter } from "./agent-usage.tsx";
import { AttachButton, MessageAttachments } from "./composer-attachments.tsx";
import { useComposerFiles } from "./composer-files.ts";
import type { RefusedFile } from "./composer-files.ts";
import {
  ComposerMenu,
  suggests,
  useComposerSuggestions,
} from "./composer-menu.tsx";
import type { ComposerSuggestion } from "./composer-menu.tsx";
import { ComposerTokenKind, replaceToken, tokenAt } from "./composer-token.ts";
import { offeredModels } from "./offered-models.ts";
import { keepSentFiles, takeBack } from "./taken-back.ts";

// What the file picker offers; whatever is picked or dropped is read by its bytes all the same.
const ACCEPTED_FILES = [
  ...Object.values(AttachmentImageType),
  PDF_TYPE,
  ".pdf",
  "text/*",
  ".csv",
  ".tsv",
  ".md",
  ".json",
];

// An empty message only disables sending, so it needs no message of its own.
const composerSchema = z.object({ text: z.string().trim().min(1) });

// Streaming changes the view every frame, while the composer needs only these.

/** A summary the user asked for is being written. */
const isCompacting = ({ compaction }: MotokoSessionView) =>
  compaction?.status === "running" && compaction.reason === "manual";

/** The conversation holds a message, so its next request holds more than the prompt. */
const holdsMessages = (view: MotokoSessionView) => view.items.length > 0;

/**
 * Summarizing a conversation's older messages as the user asks: going while the summary is written,
 * whether it found nothing old enough, and why asking failed, each of the conversation on screen.
 */
function useCompaction(sessionId: string | null) {
  const summarizing = useSessionView(sessionId, isCompacting);

  const compact = useMutation({
    mutationFn: ({
      id,
      instructions,
    }: {
      id: string | null;
      instructions: string | null;
    }) =>
      // A conversation not yet started holds nothing to summarize.
      id === null
        ? Promise.resolve(CompactionOutcome.NothingOld)
        : compactSession(id, instructions),
  });

  const asked = compact.variables?.id === sessionId;

  return {
    compact,
    compacting: summarizing || compact.isPending,
    nothingOld: asked && compact.data === CompactionOutcome.NothingOld,
    error: asked ? compact.error : null,
  };
}

/**
 * How much of its model's window the conversation's next request fills, once it holds a message,
 * with the way to summarize it.
 */
function ComposerContext({
  sessionId,
  contextWindow,
  ...meter
}: {
  sessionId: string | null;
  contextWindow: number | null | undefined;
} & Omit<ComponentProps<typeof ContextMeter>, "used" | "window">) {
  const started = useSessionView(sessionId, holdsMessages);
  const busy = useSessionView(sessionId, isBusy);
  const { data } = useQuery(contextTokensQuery(sessionId));

  return started && data !== undefined && contextWindow ? (
    <ContextMeter
      {...meter}
      used={data}
      window={contextWindow}
      canCompact={meter.canCompact && !busy}
    />
  ) : null;
}

/** Why the conversation's model cannot run, with the way to the settings that would let it. */
function ModelUnavailable({
  settings,
  model,
}: {
  settings: OfferedModels;
  model: AgentModelRef;
}) {
  const { t } = useTranslation();

  const name = modelOption(settings, model)?.name ?? model.id;

  const provider =
    settings.providers.find((each) => each.provider === model.provider)?.name ??
    model.provider;

  return (
    <p className="px-1 text-xs text-warning">
      {t("agent.model-unavailable", { model: name, provider })}{" "}
      <Link
        to="/settings"
        search={{ section: SettingsSection.Models }}
        className="underline underline-offset-2">
        {t("agent.open-settings")}
      </Link>
    </p>
  );
}

/**
 * What the window shows, as a message sends it: a listing's page named in the app's language, or
 * nothing of it once the user detached the listing.
 */
function sentScreen(
  screen: AgentScreen | null,
  attached: SymbolRef | null,
  nameOf: (symbol: SymbolRef) => string | undefined
): AgentScreen | null {
  if (screen?.kind !== ScreenKind.Listing) return screen;

  return attached && { ...screen, name: nameOf(attached) };
}

/**
 * What the composer has to say under the input: a model that cannot run or see the images
 * attached, files it would not take, a summary with nothing to fold, a change that failed.
 */
function ComposerNotes({
  unavailable,
  blind,
  unreadable,
  refused,
  nothingOld,
  errors,
}: {
  unavailable: ComponentProps<typeof ModelUnavailable> | null;
  /** The model the message goes to by its name, where it sees no images. */
  blind: string | null;
  /** The message carries images that model would not see. */
  unreadable: boolean;
  refused: readonly RefusedFile[];
  nothingOld: boolean;
  errors: readonly { title: string; error: Error | null }[];
}) {
  const { t } = useTranslation();

  return (
    <>
      {unavailable ? <ModelUnavailable {...unavailable} /> : null}
      {unreadable && blind ? (
        <p className="px-1 text-xs text-warning">
          {t("agent.attachments.no-images", { model: blind })}
        </p>
      ) : null}
      {refused.map(({ name, reason }) => (
        <p key={name} className="px-1 text-xs text-warning">
          {t(`agent.attachments.refused.${reason}`, { name })}
        </p>
      ))}
      {nothingOld ? (
        <p className="px-1 text-xs text-muted">
          {t("agent.compaction.nothing-old")}
        </p>
      ) : null}
      {errors.map(({ title, error }) =>
        error ? (
          <ErrorAlert key={title} title={title} description={error.message} />
        ) : null
      )}
    </>
  );
}

/** Stops what the agent is doing, and sends the message, each shown while it applies. */
function ComposerButtons({
  canStop,
  stopping,
  onStop,
  canWrite,
  sending,
  canSend,
}: {
  canStop: boolean;
  stopping: boolean;
  onStop: () => void;
  canWrite: boolean;
  sending: boolean;
  canSend: boolean;
}) {
  const { t } = useTranslation();

  return (
    <>
      {canStop ? (
        <Button
          isIconOnly
          size="sm"
          variant="tertiary"
          aria-label={t("agent.stop")}
          isPending={stopping}
          onPress={onStop}>
          <Icon icon={StopIcon} />
        </Button>
      ) : null}
      {canWrite ? (
        <Button
          isIconOnly
          type="submit"
          size="sm"
          variant="secondary"
          aria-label={t("agent.send")}
          isPending={sending}
          isDisabled={!canSend}>
          <Icon icon={ArrowUp02Icon} />
        </Button>
      ) : null}
    </>
  );
}

/** Where the caret stands in `input`, which a completion moves too. */
function useCaret(input: RefObject<HTMLTextAreaElement | null>) {
  const [caret, setCaret] = useState(0);

  // Chromium fires `selectionchange` at a textarea without bubbling, so React's `onSelect` misses it.
  useEffect(() => {
    const element = input.current;

    if (!element) return;

    const follow = () => setCaret(element.selectionStart);

    element.addEventListener("selectionchange", follow);

    return () => element.removeEventListener("selectionchange", follow);
  }, [input]);

  return [caret, setCaret] as const;
}

/**
 * Takes a key pressed while the suggestions are open: Escape closes them through `dismiss`, Tab
 * picks the option in focus and Enter is left to the Autocomplete. Says whether the key was theirs.
 */
function menuKey(
  event: KeyboardEvent<HTMLTextAreaElement>,
  dismiss: () => void
): boolean {
  if (event.key === "Escape") {
    event.preventDefault();
    dismiss();

    return true;
  }

  // Enter picks through the Autocomplete; Tab picks the same option.
  if (event.key === "Tab") {
    event.preventDefault();

    // The active descendant trails typing by design, so the focused option is read instead.
    const list = event.currentTarget.getAttribute("aria-controls");

    document
      .getElementById(list ?? "")
      ?.querySelector<HTMLElement>("[data-focused]")
      ?.click();

    return true;
  }

  if (event.key === "Enter") {
    event.preventDefault();

    return true;
  }

  return false;
}

/** Names a send under way, which the cache knows of before the composer renders it as pending. */
const SEND_KEY = ["agent", "send"];

/** The model's name where it sees no images, which then keep a message from going. */
const blindName = (option: AgentModelOption | undefined) =>
  option && !option.images ? option.name : null;

/** Whether an external agent runs the conversation, or would: no call of its waits for the user. */
const runsExternally = (sessionId: string | null, pick: AgentModelPick) =>
  sessionId === null
    ? pickedAgent(pick.model) !== undefined
    : isExternalSession(sessionId);

/** What the conversation may run on, once the settings load and the list tells of it. */
function useOfferedModels(
  sessionId: string | null,
  current: AgentSession | undefined
) {
  const { data: settings } = useQuery(agentSettingsQuery());
  const { data: externalAgents } = useQuery(externalAgentsQuery());

  return settings && externalAgents && (sessionId === null || current)
    ? offeredModels(settings, externalAgents, current ?? null)
    : undefined;
}

/**
 * What the conversation on screen runs on and how it asks, or what a new one would, and the way to
 * change either. A new conversation is created by its first message (`session`), on what was
 * picked for it, so picking alone leaves no empty conversation behind.
 */
function useConversationSetup(sessionId: string | null) {
  const queryClient = useQueryClient();
  const select = useAgentStore((state) => state.select);
  const unstarted = useAgentStore((state) => state.unstarted);
  const setUnstarted = useAgentStore((state) => state.setUnstarted);
  const { data: sessions } = useQuery(agentSessionsQuery());
  const current = sessions?.find((each) => each.id === sessionId);
  const settings = useOfferedModels(sessionId, current);

  const pick: AgentModelPick =
    sessionId === null
      ? unstarted.pick
      : { model: current?.model ?? null, thinking: current?.thinking ?? null };

  const model =
    settings &&
    (pick.model ?? { provider: settings.provider, id: settings.model });

  const setModel = useMutation(
    orpc.agent.setModel.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: orpc.agent.sessions.key() }),
    })
  );

  const setApprovalMode = useMutation(
    orpc.agent.setApprovalMode.mutationOptions({
      onSettled: () =>
        queryClient.invalidateQueries({ queryKey: orpc.agent.sessions.key() }),
    })
  );

  async function session() {
    if (sessionId !== null) return sessionId;

    const { pick, approvalMode } = useAgentStore.getState().unstarted;

    const created = await client.agent.createSession({
      ...pick,
      approvalMode,
    });

    // Seeded before it is shown, so the picker keeps showing what was picked.
    queryClient.setQueryData(agentSessionsQuery().queryKey, (old) => [
      created,
      ...(old ?? []),
    ]);
    select(created.id);
    setUnstarted({ approvalMode: ApprovalMode.Ask });

    return created.id;
  }

  async function pickModel(next: AgentModelPick) {
    setUnstarted({ pick: next });

    if (sessionId !== null) {
      await setModel.mutateAsync({ id: sessionId, pick: next });
    }
  }

  function pickApprovalMode(mode: ApprovalMode) {
    if (sessionId === null) setUnstarted({ approvalMode: mode });
    else setApprovalMode.mutate({ id: sessionId, mode });
  }

  // The next run's model, whose window the context has to fit and which may see no images.
  const option = settings && model && modelOption(settings, model);

  return {
    settings,
    pick,
    contextWindow: option?.contextWindow,
    external: runsExternally(sessionId, pick),
    /** The next run's model by its name where it sees no images; until the settings load, it is taken to. */
    blind: blindName(option),
    // Until the settings load, the model is taken to run rather than flash the notice.
    unavailable:
      settings && model && !isModelReady(settings, model)
        ? { settings, model }
        : null,
    approvalMode:
      sessionId === null
        ? unstarted.approvalMode
        : (current?.approvalMode ?? ApprovalMode.Ask),
    session,
    setModel,
    setApprovalMode,
    pickModel,
    pickApprovalMode,
  };
}

/** How the conversation's calls ask, where one can, and the model its next run goes on. */
function RunSetup({
  sessionId,
  setup: {
    settings,
    pick,
    external,
    approvalMode,
    setApprovalMode,
    pickApprovalMode,
    pickModel,
  },
  isDisabled,
}: {
  sessionId: string | null;
  setup: ReturnType<typeof useConversationSetup>;
  /** Holds the model as it is. */
  isDisabled: boolean;
}) {
  return (
    <>
      {/* A browser's messages ask before every call, whatever the mode the computer set. */}
      {inWindow && !external ? (
        <ApprovalModeMenu
          mode={approvalMode}
          isDisabled={setApprovalMode.isPending}
          onChange={pickApprovalMode}
        />
      ) : null}
      {settings ? (
        <AgentModelPicker
          // What it shows while saving belongs to the conversation it was picked in.
          key={sessionId}
          settings={settings}
          pick={pick}
          followsDefault={sessionId === null || !external}
          isDisabled={isDisabled}
          onChange={pickModel}
        />
      ) : null}
    </>
  );
}

/**
 * Puts messages taken back before what is being written, which came after them. They wait while a
 * message is on its way, since the composer empties once the backend has it.
 */
function useTakenBack(
  form: UseFormReturn<z.infer<typeof composerSchema>>,
  files: ReturnType<typeof useComposerFiles>,
  sending: boolean
) {
  const takenBack = useAgentStore((state) => state.takenBack);
  const clearTakenBack = useAgentStore((state) => state.clearTakenBack);

  useEffect(() => {
    if (takenBack === null || sending) return;

    const written = form.getValues("text");

    form.setValue(
      "text",
      [takenBack.text, written].filter((part) => part.trim()).join("\n\n")
    );
    form.setFocus("text");
    files.takeBack(takenBack.files, takenBack.missing);
    clearTakenBack();
  }, [takenBack, form, files, sending, clearTakenBack]);
}

/**
 * Writes to the conversation on screen, starting one when there is none, on a model that can run. A message sent
 * while the agent works joins what it is doing, and one it has not read yet comes back as the run stops. Enter sends and
 * Shift+Enter breaks the line; Enter that confirms an input method's composition does neither. `@` suggests a
 * listing and a leading `/` a skill: while the list is open, Enter and Tab pick and Escape closes it.
 */
export function AgentComposer({
  sessionId,
  running,
  screen,
}: {
  sessionId: string | null;
  running: boolean;
  /** What the window shows. */
  screen: AgentScreen | null;
}) {
  // The listing on screen, which the user may detach from the message.
  const focus = screen?.kind === ScreenKind.Listing ? screen.symbol : null;

  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const detachedFocus = useAgentStore((state) => state.detachedFocus);
  const draft = useAgentStore((state) => state.draft);
  const setDraft = useAgentStore((state) => state.setDraft);
  const addTakenBack = useAgentStore((state) => state.addTakenBack);

  const setup = useConversationSetup(sessionId);

  const {
    contextWindow,
    blind,
    unavailable,
    session,
    setModel,
    setApprovalMode,
  } = setup;

  const form = useForm({
    resolver: zodResolver(composerSchema),
    defaultValues: { text: "" },
  });

  const text = useWatch({ control: form.control, name: "text" });

  const input = useRef<HTMLTextAreaElement | null>(null);
  const [caret, setCaret] = useCaret(input);

  const files = useComposerFiles({
    blind: blind !== null,
    insertText: (words) =>
      form.setValue("text", text.slice(0, caret) + words + text.slice(caret)),
  });

  // The token Escape closed the menu on, which stays closed until the caret leaves it.
  const [dismissed, setDismissed] = useState<number | null>(null);

  const token = tokenAt(text, caret);
  const suggestions = useComposerSuggestions(token, focus);

  const menuOpen =
    token !== null &&
    token.start !== dismissed &&
    suggestions.some((each) => suggests(each.keywords, token.query));

  function complete(suggestion: ComposerSuggestion) {
    if (!token) return;

    const next = replaceToken(text, token, suggestion.value);

    form.setValue("text", next.text);
    setCaret(next.caret);
    requestAnimationFrame(() =>
      input.current?.setSelectionRange(next.caret, next.caret)
    );
  }

  const attachedFocus =
    focus && symbolKey(focus) !== detachedFocus ? focus : null;

  // A message handed back for editing replaces what is being written.
  useEffect(() => {
    if (draft === null) return;

    form.setValue("text", draft);
    form.setFocus("text");
    setDraft(null);
  }, [draft, form, setDraft]);

  const compaction = useCompaction(sessionId);
  const { compact, compacting } = compaction;
  const busy = running || compacting;
  const written = text.trim() !== "";

  // What keeps a message from going besides a run under way: a model that cannot run, or files it
  // cannot carry yet.
  const held = unavailable !== null || !files.ready;

  const abort = useMutation(
    orpc.agent.abort.mutationOptions({
      onSuccess: (messages) => addTakenBack(takeBack(messages)),
    })
  );

  const send = useMutation({
    mutationKey: SEND_KEY,
    onMutate: () => {
      compact.reset();
      abort.reset();
    },
    mutationFn: async ({
      message,
      attachments,
    }: {
      message: string;
      attachments: File[];
    }) => {
      const id = await session();
      const locale = currentLocale();

      const submissionId = await client.agent.send({
        id,
        text: message,
        attachments,
        screen: sentScreen(screen, attachedFocus, (symbol) =>
          // The attachment above the input has already asked for it.
          listingName(
            queryClient.getQueryData(listingQuery(symbol).queryKey),
            locale
          )
        ),
        locale,
        timeZone: currentTimeZone(),
      });

      if (running) keepSentFiles(submissionId, attachments);
    },
    onSuccess: () => {
      form.reset();
      files.clear();
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: orpc.agent.sessions.key() }),
  });

  const sending = send.isPending;

  useTakenBack(form, files, sending);

  function stop() {
    if (sessionId === null) return;

    // A summary stopped before it lands has nothing to say of what it would fold.
    compact.reset();
    abort.mutate(sessionId);
  }

  const submit = form.handleSubmit(({ text }) => {
    const command = messageCommand(text);

    if (command?.command === AgentCommand.Compact) {
      // It is asked for between runs, as its button is; the text stays until then.
      if (busy) return;

      compact.mutate(
        { id: sessionId, instructions: command.rest || null },
        { onSuccess: () => form.reset() }
      );
    } else if (queryClient.isMutating({ mutationKey: SEND_KEY }) === 0) {
      // The text stays until the backend has it, so Enter pressed again would send it twice.
      send.mutate({
        message: text,
        attachments: files.files.map((pending) => pending.file),
      });
    }
  });

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;

    if (menuOpen && menuKey(event, () => setDismissed(token.start))) return;

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();

      if (!compacting && !held) void submit();
    }
  }

  return (
    <Form
      validationBehavior="aria"
      className="flex shrink-0 flex-col gap-2 pt-2"
      onSubmit={(event) => void submit(event)}>
      {send.error ? (
        <ErrorAlert
          title={t("agent.send-failed")}
          description={send.error.message}
        />
      ) : null}
      {compaction.error ? (
        <ErrorAlert
          title={t("agent.compaction.failed")}
          description={compaction.error.message}
        />
      ) : null}
      {/* It holds its attachments a gap inside its edge, so it rounds wider by the gap, as a floating pane does. */}
      <DropZone
        aria-label={t("agent.attachments.drop")}
        getDropOperation={(types) =>
          types.has(DIRECTORY_DRAG_TYPE) ? "cancel" : "copy"
        }
        onDrop={files.drop}
        className="relative rounded-tray border border-border bg-field shadow-xs transition-colors focus-within:border-field-border-focus data-drop-target:border-accent">
        <MessageAttachments
          focus={focus}
          files={files.files}
          blind={blind !== null}
          onRemove={files.remove}
        />
        <Controller
          control={form.control}
          name="text"
          render={({ field }) => (
            <Autocomplete
              inputValue={field.value}
              onInputChange={field.onChange}
              filter={(keywords) =>
                token !== null && suggests(keywords, token.query)
              }>
              {menuOpen ? (
                <ComposerMenu
                  label={t(
                    token.kind === ComposerTokenKind.Skill
                      ? "agent.composer-menu.skills"
                      : "agent.composer-menu.listings"
                  )}
                  suggestions={suggestions}
                  onPick={complete}
                />
              ) : null}
              <TextField aria-label={t("agent.placeholder")} className="w-full">
                <TextArea
                  name={field.name}
                  ref={(element) => {
                    field.ref(element);
                    input.current = element;
                  }}
                  rows={1}
                  className="block field-sizing-content max-h-50 min-h-10 w-full resize-none rounded-none border-0 bg-transparent px-3 pt-2 pb-1 text-sm leading-6 shadow-none ring-0"
                  placeholder={t("agent.placeholder")}
                  // The Autocomplete turns spell checking off as for a search field; a message keeps it.
                  spellCheck
                  onBlur={field.onBlur}
                  onKeyDown={onKeyDown}
                  // A screenshot pasted rides with the message rather than as its name.
                  onPaste={files.paste}
                />
              </TextField>
            </Autocomplete>
          )}
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <div className="flex min-w-0 items-center gap-1">
            <AttachButton accepts={ACCEPTED_FILES} onPick={files.pick} />
            <RunSetup
              sessionId={sessionId}
              setup={setup}
              // A run keeps the model it started on, so the next one takes the change.
              isDisabled={busy}
            />
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <ComposerContext
              sessionId={sessionId}
              contextWindow={contextWindow}
              compacting={compacting}
              canCompact={!busy && unavailable === null}
              onCompact={() =>
                compact.mutate({ id: sessionId, instructions: null })
              }
            />
            <ComposerButtons
              canStop={busy && sessionId !== null}
              stopping={abort.isPending}
              onStop={stop}
              // A message joins a run going on, but waits for a summary.
              canWrite={!compacting && (!running || written)}
              sending={sending}
              canSend={written && !held}
            />
          </div>
        </div>
      </DropZone>
      <ComposerNotes
        unavailable={unavailable}
        blind={blind}
        unreadable={files.unreadable}
        refused={files.refused}
        nothingOld={compaction.nothingOld}
        errors={[
          { title: t("agent.stop-failed"), error: abort.error },
          { title: t("agent.model-picker.failed"), error: setModel.error },
          {
            title: t("agent.approval-mode.failed"),
            error: setApprovalMode.error,
          },
        ]}
      />
    </Form>
  );
}
