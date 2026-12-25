import { useMemo, useState } from "react";

import {
  Button,
  FieldError,
  Form,
  Input,
  Label,
  Modal,
  Switch,
  TextArea,
  TextField,
} from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import * as z from "zod";

import {
  MEMORY_BODY_LENGTH,
  MEMORY_DESCRIPTION_LENGTH,
  holdsSecret,
} from "@solyx/core/memory";
import type { Memory, MemoryChange } from "@solyx/core/memory";
import { matchesFilter } from "@solyx/utils/search";

import { useClock } from "../../app/clock.ts";
import { client, orpc } from "../../app/rpc.ts";
import { EditorFooter, EditorModal } from "../../components/editor-modal.tsx";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { FilterField } from "../../components/filter-field.tsx";
import { SectionLoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { Section } from "../../components/section.tsx";
import { ListingName } from "../market/listing-name.tsx";
import { SettingsList, SettingsRow } from "../settings/settings-list.tsx";
import { memorySettingsQuery } from "../settings/settings-query.ts";

import { memoryQuery } from "./memory-query.ts";

/** A memory as the user edits it; rebuilt per language so field errors come out localized. */
function useMemoryChangeSchema() {
  const { t } = useTranslation();

  return useMemo(() => {
    const text = (max: number) =>
      z
        .string()
        .trim()
        .max(max, { error: t("settings.memory.too-long", { count: max }) })
        .refine((value) => !holdsSecret(value), {
          error: t("settings.memory.secret"),
        });

    return z.object({
      description: text(MEMORY_DESCRIPTION_LENGTH).pipe(
        z.string().min(1, { error: t("settings.memory.description-required") })
      ),
      body: text(MEMORY_BODY_LENGTH),
    });
  }, [t]);
}

/** One memory: its description, what it is about and when it was written, edited in a modal. */
function MemoryRow({ memory }: { memory: Memory }) {
  const { t } = useTranslation();
  const clock = useClock();
  const [editing, setEditing] = useState(false);

  const form = useForm({
    resolver: zodResolver(useMemoryChangeSchema()),
    reValidateMode: "onSubmit",
    defaultValues: { description: memory.description, body: memory.body },
  });

  const save = useMutation({
    mutationFn: (change: MemoryChange) =>
      client.memory.update({ id: memory.id, change }),
    onSuccess: () => setEditing(false),
  });

  const forget = useMutation({
    mutationFn: () => client.memory.forget(memory.id),
  });

  const submit = form.handleSubmit((change) => save.mutate(change));

  const edit = () => {
    form.reset({ description: memory.description, body: memory.body });
    save.reset();
    setEditing(true);
  };

  const error = forget.error;

  return (
    <SettingsRow
      label={<span className="line-clamp-2">{memory.description}</span>}
      description={
        <span className="flex min-w-0 items-center gap-1">
          <span className="shrink-0">
            {t(`settings.memory.kinds.${memory.kind}`)}
          </span>
          {memory.listing ? (
            <>
              <span className="shrink-0">· {memory.listing.symbol}</span>
              <ListingName symbol={memory.listing} />
            </>
          ) : null}
          <span className="shrink-0">· {clock.date(memory.updatedAt)}</span>
        </span>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="secondary"
            isDisabled={forget.isPending}
            onPress={edit}>
            {t("settings.edit")}
          </Button>
          <Button
            size="sm"
            variant="tertiary"
            isPending={forget.isPending}
            onPress={() => forget.mutate()}>
            {t("settings.memory.forget")}
          </Button>
        </>
      }>
      {memory.body ? (
        <p className="line-clamp-3 text-xs whitespace-pre-wrap text-muted">
          {memory.body}
        </p>
      ) : null}
      {error ? (
        <ErrorAlert
          title={t("settings.memory.change-failed")}
          description={error.message}
        />
      ) : null}
      <EditorModal
        title={t("settings.memory.edit-title")}
        isOpen={editing}
        onClose={() => setEditing(false)}>
        <Form
          validationBehavior="aria"
          className="contents"
          onSubmit={(event) => void submit(event)}>
          <Modal.Body className="flex flex-col gap-3 text-foreground">
            <Controller
              control={form.control}
              name="description"
              render={({ field, fieldState }) => (
                <TextField isRequired autoFocus isInvalid={fieldState.invalid}>
                  <Label>{t("settings.memory.description")}</Label>
                  <Input {...field} autoComplete="off" />
                  <FieldError>{fieldState.error?.message}</FieldError>
                </TextField>
              )}
            />
            <Controller
              control={form.control}
              name="body"
              render={({ field, fieldState }) => (
                <TextField isInvalid={fieldState.invalid}>
                  <Label>{t("settings.memory.body")}</Label>
                  <TextArea {...field} rows={4} />
                  <FieldError>{fieldState.error?.message}</FieldError>
                </TextField>
              )}
            />
            {save.error ? (
              <ErrorAlert
                title={t("settings.memory.change-failed")}
                description={save.error.message}
              />
            ) : null}
          </Modal.Body>
          <EditorFooter
            saving={save.isPending}
            onCancel={() => setEditing(false)}
          />
        </Form>
      </EditorModal>
    </SettingsRow>
  );
}

/**
 * Whether the agent uses its memories, then what it kept across conversations, each memory
 * rewritten or forgotten here.
 */
export function MemorySettings() {
  const { t } = useTranslation();
  const memories = useQuery(memoryQuery());
  const settings = useQuery(memorySettingsQuery());
  const [filter, setFilter] = useState("");

  const enable = useMutation(orpc.settings.setMemoryEnabled.mutationOptions());

  const error = memories.error ?? settings.error;

  if (error) {
    return (
      <SectionLoadError
        error={error}
        onRetry={() =>
          void Promise.all([memories.refetch(), settings.refetch()])
        }
      />
    );
  }

  const { data } = memories;

  if (!data || !settings.data) return <LoadingState />;

  const shown = data.filter((memory) =>
    matchesFilter(
      filter,
      memory.description,
      memory.body,
      memory.listing?.symbol
    )
  );

  return (
    <Section
      title={t("settings.sections.memory")}
      description={t("settings.memory.description-text")}>
      <div className="flex flex-col gap-3">
        <SettingsList>
          <SettingsRow
            label={t("settings.memory.enabled")}
            description={t("settings.memory.enabled-description")}
            actions={
              <Switch
                isSelected={settings.data.enabled}
                isDisabled={enable.isPending}
                onChange={(enabled) => enable.mutate(enabled)}>
                <Switch.Content>
                  <Switch.Control>
                    <Switch.Thumb />
                  </Switch.Control>
                  <span className="sr-only">
                    {t("settings.memory.enabled")}
                  </span>
                </Switch.Content>
              </Switch>
            }
          />
        </SettingsList>
        {enable.error ? (
          <ErrorAlert
            title={t("settings.save-failed")}
            description={enable.error.message}
          />
        ) : null}
        {data.length === 0 ? (
          <p className="text-xs text-muted">{t("settings.memory.empty")}</p>
        ) : (
          <>
            <FilterField
              label={t("settings.memory.filter")}
              value={filter}
              onChange={setFilter}
              className="ml-auto w-56"
            />
            {shown.length > 0 ? (
              <SettingsList>
                {shown.map((memory) => (
                  <MemoryRow key={memory.id} memory={memory} />
                ))}
              </SettingsList>
            ) : (
              <p className="text-xs text-muted">
                {t("settings.memory.no-matches", { query: filter.trim() })}
              </p>
            )}
          </>
        )}
      </div>
    </Section>
  );
}
