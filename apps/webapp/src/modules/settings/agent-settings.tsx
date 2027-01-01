import { useMemo, useState } from "react";
import type { ReactNode } from "react";

import { Button, cn } from "@heroui/react";
import { BotIcon, Key01Icon, UserCircleIcon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import { AgentAuth, AgentThinking } from "@solyx/agent/providers";
import type { AgentProvider } from "@solyx/agent/providers";
import { SecretState, endpointSchema } from "@solyx/api/settings";
import type {
  AgentProviderSettings,
  AgentSettings as Settings,
} from "@solyx/api/settings";
import { DecisionMode, MagiUnit } from "@solyx/core/council";

import { client, orpc } from "../../app/rpc.ts";
import { Icon } from "../../components/icon.tsx";
import { SectionLoadError, loadFailure } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { LogoMark } from "../../components/logo-mark.tsx";
import { Section } from "../../components/section.tsx";
import { AgentModelPicker } from "../agent/agent-model-picker.tsx";
import { ProviderMark } from "../agent/agent-provider-mark.tsx";

import { AddAgentProvider } from "./add-agent-provider.tsx";
import { ExternalAgents } from "./external-agents.tsx";
import { KeySignIn } from "./key-sign-in.tsx";
import { matching } from "./matching.ts";
import nerv from "./nerv.svg?no-inline";
import { ProviderTabs, TileTone } from "./provider-tile.tsx";
import { SecretRow, SecretsUnavailable } from "./secret-row.tsx";
import { ServerModelsRow } from "./server-models-row.tsx";
import {
  AdvancedRows,
  RowSwitch,
  SaveError,
  SelectRow,
  SettingsList,
  SettingsRow,
} from "./settings-list.tsx";
import { agentSettingsQuery, secretsQuery } from "./settings-query.ts";
import { SubscriptionSignIn } from "./subscription-sign-in.tsx";
import { TextSettingRow } from "./text-setting-row.tsx";
import { useChange } from "./use-change.ts";

const AUTH_ICON: Record<AgentAuth, IconSvgElement> = {
  [AgentAuth.ApiKey]: Key01Icon,
  [AgentAuth.Subscription]: UserCircleIcon,
};

// The MAGI are NERV's, so they carry its leaf, in the text's colour like the agent beside them.
const DECISION_MODE_ICON: Record<DecisionMode, ReactNode> = {
  [DecisionMode.Single]: <Icon icon={BotIcon} />,
  [DecisionMode.Magi]: (
    <LogoMark logo={{ src: nerv, colored: false }} name="MAGI" />
  ),
};

/** What a provider's tile says of it. */
function providerState(
  t: TFunction,
  { enabled, usable, auth, server }: AgentProviderSettings
) {
  if (!enabled) return t("settings.agent.provider-states.off");

  if (usable) return t("settings.agent.provider-states.ready");

  if (server)
    return server.failure
      ? t("settings.agent.provider-states.unreachable")
      : t("settings.agent.provider-states.no-models");

  return auth === AgentAuth.Subscription
    ? t("settings.agent.provider-states.needs-sign-in")
    : t("settings.agent.provider-states.needs-key");
}

const providerTone = ({ enabled, usable }: AgentProviderSettings) =>
  enabled ? (usable ? TileTone.Ready : TileTone.Incomplete) : TileTone.Quiet;

/** The model that names conversations: one the user picks, or each conversation's own. */
function TitleModelRow({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const label = t("settings.agent.title-model");

  const save = useMutation({
    mutationFn: async (model: Settings["titleModel"]) => {
      await client.settings.setTitleModel(model);
      // Settles on the refetched settings, so the picker never shows the old model.
      await queryClient.invalidateQueries(
        { queryKey: orpc.settings.agent.key() },
        { cancelRefetch: false }
      );
    },
  });

  return (
    <SettingsRow
      label={label}
      description={t("settings.agent.title-model-description")}
      actions={
        <AgentModelPicker
          aria-label={label}
          settings={settings}
          pick={{ model: settings.titleModel, thinking: null }}
          fallback={t("settings.agent.magi.conversation-model")}
          thinks={false}
          placement="bottom end"
          onChange={(next) => save.mutateAsync(next.model)}
        />
      }>
      <SaveError error={save.error} />
    </SettingsRow>
  );
}

/** What a new conversation starts on, and who decides its forecasts and proposals. */
function NewConversationSettings({ settings }: { settings: Settings }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const start = useChange();

  const { providers, provider, model, thinking, decisionMode, magi, models } =
    settings;

  const offered = models.filter((option) => option.provider === provider);
  const reasoning = offered.find((option) => option.id === model)?.reasoning;

  const defaultName =
    providers.find((each) => each.provider === provider)?.name ?? provider;

  return (
    <Section title={t("settings.agent.default-title")}>
      <SettingsList>
        <SelectRow
          label={t("settings.agent.model")}
          description={t("settings.agent.model-description", {
            provider: defaultName,
          })}
          className="w-56"
          value={model}
          isDisabled={start.isPending}
          options={offered.map((option) => ({
            id: option.id,
            label: option.name,
          }))}
          onChange={(next) =>
            start.mutate(() => client.settings.setAgentModel(next))
          }
        />
        <SelectRow
          label={t("settings.agent.thinking")}
          description={t("settings.agent.thinking-description")}
          className="w-56"
          value={thinking}
          isDisabled={start.isPending || reasoning === false}
          options={Object.values(AgentThinking).map((id) => ({
            id,
            label: t(`settings.agent.thinkings.${id}`),
          }))}
          onChange={(next) =>
            start.mutate(() => client.settings.setAgentThinking(next))
          }
        />
        <TitleModelRow settings={settings} />
        <SelectRow
          label={t("settings.agent.decision-mode")}
          description={t("settings.agent.decision-mode-description")}
          className="w-56"
          value={decisionMode}
          isDisabled={start.isPending}
          options={Object.values(DecisionMode).map((id) => ({
            id,
            label: t(`settings.agent.decision-modes.${id}`),
            icon: DECISION_MODE_ICON[id],
          }))}
          onChange={(next) =>
            start.mutate(() => client.settings.setAgentDecisionMode(next))
          }
        />
        {decisionMode === DecisionMode.Magi
          ? Object.values(MagiUnit).map((unit) => {
              const label = t(`settings.agent.magi.units.${unit}`);

              return (
                <SettingsRow
                  key={unit}
                  label={label}
                  description={t(`settings.agent.magi.personas.${unit}`)}
                  actions={
                    <AgentModelPicker
                      aria-label={label}
                      settings={settings}
                      pick={{ model: magi[unit], thinking: null }}
                      fallback={t("settings.agent.magi.conversation-model")}
                      thinks={false}
                      placement="bottom end"
                      onChange={(next) =>
                        // Settles on the refetched settings, so the picker never shows the old model.
                        start.mutateAsync(async () => {
                          await client.settings.setMagiModel({
                            unit,
                            model: next.model,
                          });
                          // Joins the read the settings push started.
                          await queryClient.invalidateQueries(
                            { queryKey: orpc.settings.agent.key() },
                            { cancelRefetch: false }
                          );
                        })
                      }
                    />
                  }
                />
              );
            })
          : null}
      </SettingsList>
      <SaveError error={start.error} />
    </Section>
  );
}

/** Where a provider's requests go, for one the user may point elsewhere. */
function EndpointRow({
  settings: { provider, endpoint },
  description,
}: {
  settings: AgentProviderSettings;
  description: string;
}) {
  const { t } = useTranslation();

  // Rebuilt per language so the field's error comes out localized.
  const schema = useMemo(
    () => matching(endpointSchema, t("settings.agent.endpoint-invalid")),
    [t]
  );

  return endpoint ? (
    <TextSettingRow
      label={t("settings.agent.endpoint")}
      description={description}
      value={endpoint.url}
      isDefault={endpoint.url === endpoint.default}
      schema={schema}
      onSave={(next) =>
        client.settings.setAgentEndpoint({ provider, endpoint: next })
      }
    />
  ) : null;
}

interface ConnectionProps {
  settings: AgentProviderSettings;
  /** The computer has a secret store to keep a key in. */
  available: boolean;
  onSaveKey: (provider: AgentProvider, value: string) => Promise<void>;
}

function ProviderKeyRow({
  settings: { provider, name, key },
  available,
  onSaveKey,
  hint,
  optional = false,
}: ConnectionProps & { hint: string; optional?: boolean }) {
  const { t } = useTranslation();
  const label = t("settings.agent.key-label", { provider: name });

  return (
    <SecretRow
      label={
        optional ? (
          <>
            {label}{" "}
            <span className="font-normal text-muted">
              {t("settings.secrets.optional")}
            </span>
          </>
        ) : (
          label
        )
      }
      fieldLabel={label}
      description={hint}
      state={key}
      available={available}
      onSave={(value) => onSaveKey(provider, value)}
      onRemove={() => client.settings.deleteAgentKey(provider)}
    />
  );
}

/** What a provider takes to run: a server's address, a subscription's sign-in or a key. */
function ConnectionRows(props: ConnectionProps) {
  const { t } = useTranslation();
  const { settings } = props;
  const { provider, name, server, subscription, endpoint } = settings;

  if (server) {
    return (
      <>
        <EndpointRow
          settings={settings}
          description={t("settings.agent.server-endpoint-description", {
            provider: name,
          })}
        />
        <ProviderKeyRow
          {...props}
          optional
          hint={t("settings.agent.server-key-hint", { provider: name })}
        />
        <ServerModelsRow provider={provider} name={name} />
      </>
    );
  }

  if (subscription && settings.auth === AgentAuth.Subscription) {
    return (
      <SubscriptionSignIn
        provider={provider}
        name={name}
        plan={subscription.plan}
        signedIn={subscription.signedIn}
      />
    );
  }

  return (
    <>
      <ProviderKeyRow
        {...props}
        hint={t("settings.agent.key-hint", { provider: name })}
      />
      {settings.createsKey && settings.key !== SecretState.Saved ? (
        <KeySignIn provider={provider} name={name} />
      ) : null}
      {endpoint ? (
        <AdvancedRows changed={endpoint.url !== endpoint.default}>
          <EndpointRow
            settings={settings}
            description={t("settings.agent.endpoint-description")}
          />
        </AdvancedRows>
      ) : null}
    </>
  );
}

/** One provider: switching it on, how it is paid for, and what it takes to run. */
function ProviderPanel({
  isDefault,
  save,
  ...connection
}: ConnectionProps & {
  isDefault: boolean;
  save: ReturnType<typeof useChange>;
}) {
  const { t } = useTranslation();
  const each = connection.settings;
  const { name } = each;

  return (
    <SettingsList>
      <SettingsRow
        label={
          <span className="flex items-center gap-2">
            <ProviderMark provider={each.provider} />
            {name}
          </span>
        }
        description={
          isDefault ? t("settings.agent.provider-is-default") : undefined
        }
        actions={
          <>
            {each.usable && !isDefault ? (
              <Button
                size="sm"
                variant="secondary"
                isDisabled={save.isPending}
                onPress={() =>
                  save.mutate(() =>
                    client.settings.setAgentProvider(each.provider)
                  )
                }>
                {t("settings.agent.make-default")}
              </Button>
            ) : null}
            <RowSwitch
              label={t("settings.agent.enable-provider", { provider: name })}
              isSelected={each.enabled}
              // The default model's provider cannot be switched off.
              isDisabled={save.isPending || isDefault}
              onChange={(enabled) =>
                save.mutate(() =>
                  client.settings.setAgentProviderEnabled({
                    provider: each.provider,
                    enabled,
                  })
                )
              }
            />
          </>
        }
      />
      {each.enabled && each.subscription && !each.subscription.only ? (
        <SelectRow
          label={t("settings.agent.auth")}
          description={t("settings.agent.auth-description")}
          className="w-56"
          value={each.auth}
          isDisabled={save.isPending}
          options={[
            {
              id: AgentAuth.ApiKey,
              label: t("settings.agent.auths.api-key"),
              icon: <Icon icon={AUTH_ICON[AgentAuth.ApiKey]} />,
            },
            {
              id: AgentAuth.Subscription,
              label: t("settings.agent.auths.subscription", {
                plan: each.subscription.plan,
              }),
              icon: <Icon icon={AUTH_ICON[AgentAuth.Subscription]} />,
            },
          ]}
          onChange={(next) =>
            save.mutate(() =>
              client.settings.setAgentAuth({
                provider: each.provider,
                auth: next,
              })
            )
          }
        />
      ) : null}
      {each.enabled ? <ConnectionRows {...connection} /> : null}
    </SettingsList>
  );
}

/**
 * The providers whose models conversations may pick, each opening with how it is paid for (a key,
 * or a subscription where it offers one), then what a new conversation starts on.
 */
export function AgentSettings({
  providersOnly = false,
}: {
  /** Leaves out what a new conversation starts on, as in first-run setup, where the defaults do. */
  providersOnly?: boolean;
}) {
  const { t } = useTranslation();
  // The tile the user opened; until then, or once it leaves the page, the default provider's.
  const [opened, setOpened] = useState<AgentProvider | null>(null);
  const settings = useQuery(agentSettingsQuery());
  const secrets = useQuery(secretsQuery());

  const save = useChange();

  const failure = loadFailure(settings, secrets);

  if (failure) return <SectionLoadError {...failure} />;

  if (!settings.data || !secrets.data) return <LoadingState />;

  const { providers, provider } = settings.data;

  const { available } = secrets.data;

  const shown = providers.filter((each) => each.listed);
  const hidden = providers.filter((each) => !each.listed);

  const selected =
    shown.find((each) => each.provider === opened)?.provider ?? provider;

  /** Saves a key, and starts conversations on its provider while the default one cannot run. */
  const saveKey = async (id: AgentProvider, value: string) => {
    await client.settings.saveAgentKey({ provider: id, value });

    if (id !== provider && !settings.data.ready)
      await client.settings.setAgentProvider(id);
  };

  return (
    <>
      <Section
        aria-label={t("settings.sections.models")}
        description={t("settings.agent.description")}>
        <div className="flex flex-col gap-3">
          {available ? null : <SecretsUnavailable />}
          <ProviderTabs
            label={t("settings.agent.providers-description")}
            action={
              <AddAgentProvider
                providers={hidden}
                isDisabled={save.isPending}
                onAdd={(added) => {
                  setOpened(added);
                  save.mutate(() =>
                    client.settings.setAgentProviderEnabled({
                      provider: added,
                      enabled: true,
                    })
                  );
                }}
              />
            }
            selected={selected}
            onOpen={setOpened}
            tiles={shown.map((each) => ({
              id: each.provider,
              mark: (
                <ProviderMark
                  provider={each.provider}
                  className={cn(
                    "size-5",
                    !each.enabled && "opacity-60 grayscale"
                  )}
                />
              ),
              name: each.name,
              state: providerState(t, each),
              tone: providerTone(each),
              badge:
                each.provider === provider
                  ? t("settings.agent.provider-default")
                  : undefined,
            }))}
            panel={(id) => {
              const each = shown.find((option) => option.provider === id);

              return each ? (
                <ProviderPanel
                  settings={each}
                  isDefault={id === provider}
                  available={available}
                  save={save}
                  onSaveKey={saveKey}
                />
              ) : null;
            }}
          />
          <SaveError error={save.error} />
        </div>
      </Section>
      {providersOnly ? null : (
        <>
          <NewConversationSettings settings={settings.data} />
          <ExternalAgents />
        </>
      )}
    </>
  );
}
