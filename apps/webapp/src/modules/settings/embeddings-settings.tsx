import { useMemo } from "react";

import ollama from "@lobehub/icons-static-svg/icons/ollama.svg?no-inline";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?no-inline";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { onThisComputer } from "@solyx/api/embeddings";
import { Secret, SecretState, endpointSchema } from "@solyx/api/settings";
import {
  EMBEDDINGS_DEFAULTS,
  EmbeddingsProvider,
} from "@solyx/embeddings/provider";

import { client } from "../../app/rpc.ts";
import { SectionLoadError, loadFailure } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { LogoMark } from "../../components/logo-mark.tsx";
import type { Logo } from "../../components/logo-mark.tsx";
import { Section } from "../../components/section.tsx";
import { LocalModelRow } from "../embeddings/local-model-row.tsx";

import { matching } from "./matching.ts";
import { AppSecretRow, SecretsUnavailable } from "./secret-row.tsx";
import {
  AdvancedRows,
  RowSwitch,
  SaveError,
  SelectRow,
  SettingsList,
  SettingsRow,
} from "./settings-list.tsx";
import { embeddingsSettingsQuery, secretsQuery } from "./settings-query.ts";
import { TextSettingRow } from "./text-setting-row.tsx";
import { useChange } from "./use-change.ts";

const LOGOS: Record<EmbeddingsProvider, Logo> = {
  [EmbeddingsProvider.Local]: { src: ollama, colored: false },
  [EmbeddingsProvider.OpenAI]: { src: openai, colored: false },
};

/** Experimental: news grouping that also joins items whose vectors read alike. */
export function EmbeddingsSettings() {
  const { t } = useTranslation();
  const settings = useQuery(embeddingsSettingsQuery());
  const secrets = useQuery(secretsQuery());

  const save = useChange();

  // Rebuilt per language so the field's error comes out localized.
  const baseURLSchema = useMemo(
    () => matching(endpointSchema, t("settings.embeddings.base-url-invalid")),
    [t]
  );

  const failure = loadFailure(settings, secrets);

  if (failure) return <SectionLoadError {...failure} />;

  if (!settings.data || !secrets.data) return <LoadingState />;

  const { enabled, provider, space, measured, ollamaBaseURL } = settings.data;
  const { available, states } = secrets.data;
  const enabledLabel = t("settings.embeddings.enabled");

  return (
    <Section
      title={t("settings.embeddings.title")}
      description={t("settings.embeddings.description")}>
      <div className="flex flex-col gap-3">
        <SettingsList>
          <SettingsRow
            label={enabledLabel}
            description={t("settings.embeddings.enabled-description")}
            actions={
              <RowSwitch
                label={enabledLabel}
                isSelected={enabled}
                isDisabled={save.isPending}
                onChange={(next) =>
                  save.mutate(() => client.settings.setEmbeddingsEnabled(next))
                }
              />
            }
          />
          <SelectRow
            label={t("settings.embeddings.provider")}
            description={
              provider === EmbeddingsProvider.Local &&
              !onThisComputer(ollamaBaseURL)
                ? t("settings.embeddings.provider-descriptions.local-host", {
                    host: new URL(ollamaBaseURL).host,
                  })
                : t(`settings.embeddings.provider-descriptions.${provider}`)
            }
            className="w-44"
            value={provider}
            isDisabled={save.isPending}
            options={Object.values(EmbeddingsProvider).map((each) => {
              const label = t(`settings.embeddings.providers.${each}`);

              return {
                id: each,
                label,
                icon: <LogoMark logo={LOGOS[each]} name={label} />,
              };
            })}
            onChange={(next) =>
              save.mutate(() => client.settings.setEmbeddingsProvider(next))
            }
          />
          <SettingsRow
            label={t("settings.embeddings.model")}
            description={
              measured
                ? t("settings.embeddings.measured")
                : t("settings.embeddings.unmeasured")
            }
            value={space}
          />
          {provider === EmbeddingsProvider.Local ? (
            <>
              <LocalModelRow />
              <AdvancedRows
                changed={
                  ollamaBaseURL !==
                    EMBEDDINGS_DEFAULTS[EmbeddingsProvider.Local].baseURL ||
                  states[Secret.OllamaEmbeddingsApiKey] !== SecretState.Missing
                }>
                <TextSettingRow
                  label={t("settings.embeddings.base-url")}
                  description={t("settings.embeddings.base-url-description")}
                  value={ollamaBaseURL}
                  isDefault={
                    ollamaBaseURL ===
                    EMBEDDINGS_DEFAULTS[EmbeddingsProvider.Local].baseURL
                  }
                  schema={baseURLSchema}
                  onSave={(next) => client.settings.setOllamaBaseURL(next)}
                />
                {available ? (
                  <AppSecretRow
                    secret={Secret.OllamaEmbeddingsApiKey}
                    state={states[Secret.OllamaEmbeddingsApiKey]}
                    available={available}
                    optional
                  />
                ) : null}
              </AdvancedRows>
            </>
          ) : null}
          {provider === EmbeddingsProvider.OpenAI ? (
            available ? (
              <AppSecretRow
                secret={Secret.EmbeddingsApiKey}
                state={states[Secret.EmbeddingsApiKey]}
                available={available}
              />
            ) : (
              <SecretsUnavailable />
            )
          ) : null}
        </SettingsList>
        <SaveError error={save.error} />
      </div>
    </Section>
  );
}
