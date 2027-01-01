import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ExternalAgentState } from "@solyx/api/settings";
import type { ExternalAgentSettings } from "@solyx/api/settings";

import { client } from "../../app/rpc.ts";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { LoadError } from "../../components/load-error.tsx";
import { Section } from "../../components/section.tsx";
import { ProviderMark } from "../agent/agent-provider-mark.tsx";

import {
  RowSwitch,
  SaveError,
  SettingsList,
  SettingsRow,
} from "./settings-list.tsx";
import { externalAgentsQuery } from "./settings-query.ts";
import { useChange } from "./use-change.ts";

/** What the user types in a terminal, whole when they select it. */
const Command = ({ children }: { children: string }) => (
  <code className="block w-fit max-w-full overflow-x-auto rounded-md bg-surface-secondary px-2 py-1 font-mono text-xs select-all">
    {children}
  </code>
);

/** What keeps the agent from running, and what the user does about it. */
function AgentProblem({
  settings: { name, state, installPage, command, failure },
}: {
  settings: ExternalAgentSettings;
}) {
  const { t } = useTranslation();

  switch (state) {
    case ExternalAgentState.Missing:
      return (
        <p className="text-xs text-muted">
          {t("settings.external-agents.missing", { agent: name })}{" "}
          <a
            href={installPage}
            target="_blank"
            rel="noreferrer"
            className="text-accent underline underline-offset-2">
            {t("settings.external-agents.install", { agent: name })}
          </a>
        </p>
      );
    case ExternalAgentState.SignedOut:
      return (
        <div className="flex flex-col gap-2 text-xs text-muted">
          <p>{t("settings.external-agents.sign-in", { agent: name })}</p>
          <Command>{command}</Command>
        </div>
      );
    case ExternalAgentState.Failed:
      return (
        <ErrorAlert
          title={t("settings.agent.server-unreachable", { provider: name })}
          description={failure ?? ""}
        />
      );
    default:
      return null;
  }
}

function AgentRow({
  settings,
  save,
}: {
  settings: ExternalAgentSettings;
  save: ReturnType<typeof useChange>;
}) {
  const { t } = useTranslation();
  const { agent, name, enabled, state } = settings;

  return (
    <SettingsRow
      name={name}
      label={
        <span className="flex items-center gap-2">
          <ProviderMark provider={agent} />
          {name}
        </span>
      }
      value={t(`settings.external-agents.states.${state}`)}
      actions={
        <>
          {enabled ? (
            <Button
              size="sm"
              variant="secondary"
              isDisabled={save.isPending}
              onPress={() =>
                save.mutate(() => client.settings.checkExternalAgent(agent))
              }>
              {t("settings.agent.list-models")}
            </Button>
          ) : null}
          <RowSwitch
            label={t("settings.external-agents.enable", { agent: name })}
            isSelected={enabled}
            isDisabled={save.isPending}
            onChange={(on) =>
              save.mutate(() =>
                client.settings.setExternalAgentEnabled({ agent, enabled: on })
              )
            }
          />
        </>
      }>
      <AgentProblem settings={settings} />
    </SettingsRow>
  );
}

/** The agents installed on this computer that a conversation may run on in the app's agent's place. */
export function ExternalAgents() {
  const { t } = useTranslation();
  const save = useChange();
  const { data, error, refetch } = useQuery(externalAgentsQuery());

  return (
    <Section
      title={t("settings.external-agents.title")}
      description={t("settings.external-agents.description")}>
      {error ? (
        <LoadError error={error} onRetry={() => void refetch()} />
      ) : null}
      <SettingsList>
        {data?.map((settings) => (
          <AgentRow key={settings.agent} settings={settings} save={save} />
        ))}
      </SettingsList>
      <SaveError error={save.error} />
    </Section>
  );
}
