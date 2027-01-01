import { useMemo, useState } from "react";

import {
  Button,
  Description,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  NumberField,
  TextArea,
  TextField,
} from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  MessageQuestionIcon,
  SecurityCheckIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Controller, FormProvider, useForm, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import * as z from "zod";

import type { ScheduledTaskView, TaskDraft } from "@solyx/api/schedules";
import { Locale } from "@solyx/api/settings";
import { holdsSecret } from "@solyx/core/memory";
import {
  DEFAULT_SCHEDULE_CALLS,
  MAX_SCHEDULE_CALLS,
  MIN_SCHEDULE_COST,
  SCHEDULE_NAME_LENGTH,
  SCHEDULE_PROMPT_LENGTH,
  ScheduleApproval,
  ScheduleKind,
} from "@solyx/core/schedule";
import type { ScheduledTaskDraft } from "@solyx/core/schedule";
import { isEnumValue } from "@solyx/utils/is";

import { currentTimeZone, useClock } from "../../app/clock.ts";
import { currentLocale } from "../../app/i18n.ts";
import { client, orpc } from "../../app/rpc.ts";
import { EditorFooter, EditorModal } from "../../components/editor-modal.tsx";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { Icon } from "../../components/icon.tsx";
import { SectionLoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { OptionSelect } from "../../components/option-select.tsx";
import { Section } from "../../components/section.tsx";
import { showConversation } from "../agent/agent-draft.ts";
import {
  RowSwitch,
  SettingsList,
  SettingsRow,
} from "../settings/settings-list.tsx";

import {
  ChangeScopeFields,
  changeLine,
  useScopeText,
} from "./change-scope-fields.tsx";
import { CollectionList } from "./collection-settings.tsx";
import { schedulesQuery } from "./schedules-query.ts";
import {
  NEW_TIMING,
  TimingFields,
  checkScope,
  scheduleOf,
  scheduleText,
  timingFieldSchemas,
  timingOf,
} from "./timing-fields.tsx";

// The spans a task may recur at, in minutes.
const INTERVALS = [30, 60, 120, 240, 360, 720, 1440];

const APPROVAL_ICON: Record<ScheduleApproval, IconSvgElement> = {
  [ScheduleApproval.Ask]: MessageQuestionIcon,
  [ScheduleApproval.Auto]: SecurityCheckIcon,
};

const RANGE = { max: MAX_SCHEDULE_CALLS };

/** A task as its form holds it; rebuilt per language so field errors come out localized. */
function useTaskFormSchema() {
  const { t } = useTranslation();

  return useMemo(() => {
    const text = (max: number) =>
      z
        .string()
        .trim()
        .min(1, { error: t("settings.schedules.required") })
        .max(max, { error: t("settings.schedules.too-long", { count: max }) });

    return z
      .object({
        name: text(SCHEDULE_NAME_LENGTH),
        prompt: text(SCHEDULE_PROMPT_LENGTH).refine(
          (value) => !holdsSecret(value),
          { error: t("settings.schedules.secret") }
        ),
        approval: z.enum(ScheduleApproval),
        // An emptied number field holds NaN, which is no integer.
        maxToolCalls: z
          .int({ error: t("settings.schedules.max-tool-calls-range", RANGE) })
          .min(1, {
            error: t("settings.schedules.max-tool-calls-range", RANGE),
          })
          .max(MAX_SCHEDULE_CALLS, {
            error: t("settings.schedules.max-tool-calls-range", RANGE),
          }),
        // The field keeps what is typed at or above the least, and an emptied one is `null`.
        maxRunCost: z.number().min(MIN_SCHEDULE_COST).nullable(),
        ...timingFieldSchemas(t),
      })
      .superRefine(checkScope(t));
  }, [t]);
}

type TaskForm = z.infer<ReturnType<typeof useTaskFormSchema>>;

const NEW_TASK: TaskForm = {
  ...NEW_TIMING,
  name: "",
  prompt: "",
  approval: ScheduleApproval.Ask,
  maxToolCalls: DEFAULT_SCHEDULE_CALLS,
  maxRunCost: null,
};

const formOf = ({
  name,
  prompt,
  schedule,
  approval,
  maxToolCalls,
  maxRunCost,
}: ScheduledTaskDraft): TaskForm => ({
  ...NEW_TASK,
  name,
  prompt,
  approval,
  maxToolCalls,
  maxRunCost,
  ...timingOf(schedule),
});

/**
 * The task a form describes, on the clock and in the language the app shows now: a task saved
 * again follows them, so its time of day reads as the user sees it.
 */
function draftOf(form: TaskForm, enabled: boolean): TaskDraft {
  return {
    name: form.name,
    prompt: form.prompt,
    schedule: scheduleOf(form),
    timeZone: currentTimeZone(),
    locale: currentLocale(),
    approval: form.approval,
    maxToolCalls: form.maxToolCalls,
    maxRunCost: form.maxRunCost,
    enabled,
  };
}

/** Writes a task, new or kept: what to send, when, and how its calls that must ask get past. */
function TaskEditor({
  task,
  onDone,
}: {
  /** The task being edited; none for a new one. */
  task?: ScheduledTaskView;
  onDone: () => void;
}) {
  const { t } = useTranslation();

  const opened = task ? formOf(task) : NEW_TASK;

  const form = useForm({
    resolver: zodResolver(useTaskFormSchema()),
    reValidateMode: "onSubmit",
    defaultValues: opened,
  });

  const approval = useWatch({ control: form.control, name: "approval" });
  const kind = useWatch({ control: form.control, name: "kind" });

  const save = useMutation({
    mutationFn: (values: TaskForm) =>
      task
        ? client.schedules.update({
            id: task.id,
            draft: draftOf(values, task.enabled),
          })
        : client.schedules.create(draftOf(values, true)),
    onSuccess: onDone,
  });

  const remove = useMutation(
    orpc.schedules.remove.mutationOptions({ onSuccess: onDone })
  );

  const submit = form.handleSubmit((values) => save.mutate(values));
  const error = save.error ?? remove.error;

  return (
    <Form
      validationBehavior="aria"
      className="contents"
      onSubmit={(event) => void submit(event)}>
      <Modal.Body className="flex flex-col gap-3 text-foreground">
        <Controller
          control={form.control}
          name="name"
          render={({ field, fieldState }) => (
            <TextField isRequired autoFocus isInvalid={fieldState.invalid}>
              <Label>{t("settings.schedules.name")}</Label>
              <Input {...field} autoComplete="off" />
              <FieldError>{fieldState.error?.message}</FieldError>
            </TextField>
          )}
        />
        <Controller
          control={form.control}
          name="prompt"
          render={({ field, fieldState }) => (
            <TextField isRequired isInvalid={fieldState.invalid}>
              <Label>{t("settings.schedules.prompt")}</Label>
              <TextArea {...field} rows={3} />
              <Description>
                {t("settings.schedules.prompt-description")}
              </Description>
              <FieldError>{fieldState.error?.message}</FieldError>
            </TextField>
          )}
        />
        <FormProvider {...form}>
          <TimingFields
            kinds={Object.values(ScheduleKind)}
            intervals={INTERVALS}
          />
          {kind === ScheduleKind.OnChange ? (
            <ChangeScopeFields kept={opened} />
          ) : null}
        </FormProvider>
        <Controller
          control={form.control}
          name="approval"
          render={({ field }) => (
            <OptionSelect
              label={t("settings.schedules.approval")}
              description={t(
                `settings.schedules.approval-descriptions.${approval}`
              )}
              options={Object.values(ScheduleApproval).map((id) => ({
                id,
                label: t(`settings.schedules.approvals.${id}`),
                icon: <Icon icon={APPROVAL_ICON[id]} />,
              }))}
              value={field.value}
              onChange={field.onChange}
            />
          )}
        />
        <Controller
          control={form.control}
          name="maxToolCalls"
          render={({ field, fieldState }) => (
            <NumberField
              isRequired
              isInvalid={fieldState.invalid}
              minValue={1}
              maxValue={MAX_SCHEDULE_CALLS}
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}>
              <Label>{t("settings.schedules.max-tool-calls")}</Label>
              <NumberField.Group>
                <NumberField.Input className="tabular-nums" />
              </NumberField.Group>
              <Description>
                {t("settings.schedules.max-tool-calls-description")}
              </Description>
              <FieldError>{fieldState.error?.message}</FieldError>
            </NumberField>
          )}
        />
        <Controller
          control={form.control}
          name="maxRunCost"
          render={({ field }) => (
            <NumberField
              minValue={MIN_SCHEDULE_COST}
              formatOptions={{ style: "currency", currency: "USD" }}
              // An empty number field is NaN.
              value={field.value ?? NaN}
              onChange={(cost) =>
                field.onChange(Number.isNaN(cost) ? null : cost)
              }
              onBlur={field.onBlur}>
              <Label>{t("settings.schedules.max-run-cost")}</Label>
              <NumberField.Group>
                <NumberField.Input
                  className="tabular-nums"
                  placeholder={t("settings.schedules.no-max-run-cost")}
                />
              </NumberField.Group>
              <Description>
                {t("settings.schedules.max-run-cost-description")}
              </Description>
            </NumberField>
          )}
        />
        {error ? (
          <ErrorAlert
            title={t("settings.schedules.change-failed")}
            description={error.message}
          />
        ) : null}
      </Modal.Body>
      <EditorFooter
        saving={save.isPending}
        onCancel={onDone}
        remove={
          task && {
            label: t("settings.schedules.delete"),
            pending: remove.isPending,
            onPress: () => remove.mutate(task.id),
          }
        }
      />
    </Form>
  );
}

/** What a task's last run came to, with a way to the conversation it ran in. */
function LastRun({ task }: { task: ScheduledTaskView }) {
  const { t } = useTranslation();
  const clock = useClock();
  const { lastRun } = task;

  if (!lastRun) return null;

  const { sessionId } = lastRun;

  if (sessionId === null) {
    return (
      <span className="text-warning">
        {t("settings.schedules.last-failed", {
          time: clock.time(lastRun.at),
          reason: lastRun.failure ?? "",
        })}
      </span>
    );
  }

  return (
    <span className="flex items-center gap-1">
      <span>
        {task.running
          ? t("settings.schedules.running")
          : t("settings.schedules.last-run", { time: clock.time(lastRun.at) })}
      </span>
      <Button
        size="sm"
        variant="ghost"
        className="h-auto px-1 py-0 text-xs font-normal underline"
        onPress={() => showConversation(sessionId)}>
        {t("settings.schedules.open-run")}
      </Button>
    </span>
  );
}

/** One task: when it runs, when it next will and what its last run came to, edited in a modal. */
function TaskRow({ task }: { task: ScheduledTaskView }) {
  const { t } = useTranslation();
  const clock = useClock();
  const scopeText = useScopeText();
  const [editing, setEditing] = useState(false);

  const enable = useMutation({
    mutationFn: (enabled: boolean) =>
      client.schedules.update({
        id: task.id,
        // A task keeps the language it was saved in, unless the app no longer speaks it.
        draft: {
          ...task,
          enabled,
          locale: isEnumValue(Locale, task.locale)
            ? task.locale
            : currentLocale(),
        },
      }),
  });

  const run = useMutation({
    mutationFn: () => client.schedules.runNow(task.id),
  });

  return (
    <SettingsRow
      label={task.name}
      description={
        <span className="flex flex-wrap items-center gap-x-2">
          <span>{scheduleText(t, task.schedule, task.timeZone)}</span>
          {task.schedule.kind === ScheduleKind.OnChange ? (
            <span>· {scopeText(task.schedule.scope)}</span>
          ) : null}
          {task.enabled && task.schedule.kind === ScheduleKind.OnChange ? (
            <span>· {t("settings.schedules.waits")}</span>
          ) : null}
          {task.nextRunAt === null ? null : (
            <span className="tabular-nums">
              ·{" "}
              {t("settings.schedules.next-run", {
                time: clock.time(task.nextRunAt),
              })}
            </span>
          )}
          <LastRun task={task} />
          {task.missedAt === null ? null : (
            <span className="text-warning">
              {t("settings.schedules.missed", {
                time: clock.time(task.missedAt),
              })}
            </span>
          )}
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="tertiary"
            isPending={run.isPending}
            isDisabled={task.running}
            onPress={() => run.mutate()}>
            {t("settings.schedules.run-now")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              enable.reset();
              run.reset();
              setEditing(true);
            }}>
            {t("settings.edit")}
          </Button>
          <RowSwitch
            label={t("settings.schedules.enabled", { name: task.name })}
            isSelected={task.enabled}
            isDisabled={enable.isPending}
            onChange={(enabled) => enable.mutate(enabled)}
          />
        </>
      }>
      <p className="line-clamp-2 text-xs whitespace-pre-wrap text-muted">
        {task.prompt}
      </p>
      {task.lastRun && task.lastRun.changes.length > 0 ? (
        <div className="text-xs text-muted">
          <p>{t("settings.schedules.scope.ran-for")}</p>
          <ul className="list-disc pl-4">
            {task.lastRun.changes.map((change) => {
              const line = changeLine(t, change);

              return <li key={line}>{line}</li>;
            })}
          </ul>
        </div>
      ) : null}
      <EditorModal
        title={task.name}
        isOpen={editing}
        onClose={() => setEditing(false)}>
        <TaskEditor task={task} onDone={() => setEditing(false)} />
      </EditorModal>
      {enable.error ? (
        <ErrorAlert
          title={t("settings.schedules.change-failed")}
          description={enable.error.message}
        />
      ) : null}
      {run.error ? (
        <ErrorAlert
          title={t("settings.schedules.run-failed")}
          description={run.error.message}
        />
      ) : null}
    </SettingsRow>
  );
}

/**
 * The messages the agent is sent on its own while the app runs: each written, switched on or off,
 * run now and removed here.
 */
export function ScheduleSettings() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(schedulesQuery());

  if (error) {
    return <SectionLoadError error={error} onRetry={() => void refetch()} />;
  }

  if (!data) return <LoadingState />;

  return (
    <>
      <Section
        title={t("settings.schedules.collections.title")}
        description={t("settings.schedules.collections.description")}>
        <CollectionList />
      </Section>
      <TaskList tasks={data} />
    </>
  );
}

/** The tasks the agent is sent, with a way to write another. */
function TaskList({ tasks }: { tasks: ScheduledTaskView[] }) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);

  return (
    <Section
      title={t("settings.schedules.title")}
      description={t("settings.schedules.description-text")}>
      <div className="flex flex-col gap-3">
        {tasks.length === 0 ? (
          <p className="text-xs text-muted">{t("settings.schedules.empty")}</p>
        ) : (
          <SettingsList>
            {tasks.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </SettingsList>
        )}
        <Button variant="secondary" onPress={() => setAdding(true)}>
          {t("settings.schedules.add")}
        </Button>
        <EditorModal
          title={t("settings.schedules.add")}
          isOpen={adding}
          onClose={() => setAdding(false)}>
          <TaskEditor onDone={() => setAdding(false)} />
        </EditorModal>
      </div>
    </Section>
  );
}
