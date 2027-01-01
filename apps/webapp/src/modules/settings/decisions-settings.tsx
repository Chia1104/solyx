import { useMemo, useState } from "react";

import cloudflare from "@lobehub/icons-static-svg/icons/cloudflare-color.svg?no-inline";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?no-inline";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import * as z from "zod";

import {
  DECISIONS_SECRETS,
  SecretState,
  endpointSchema,
} from "@solyx/api/settings";
import type { DecisionsProviderSettings } from "@solyx/api/settings";
import { DecisionsProvider } from "@solyx/decisions/provider";

import { client, orpc } from "../../app/rpc.ts";
import { SectionLoadError, loadFailure } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { LogoMark } from "../../components/logo-mark.tsx";
import type { Logo } from "../../components/logo-mark.tsx";
import { Section } from "../../components/section.tsx";

import { matching } from "./matching.ts";
import { ProviderTabs, ProviderUseRow, TileTone } from "./provider-tile.tsx";
import { AppSecretRow, SecretsUnavailable } from "./secret-row.tsx";
import { AdvancedRows, SaveError, SettingsList } from "./settings-list.tsx";
import { decisionsSettingsQuery, secretsQuery } from "./settings-query.ts";
import { TextSettingRow } from "./text-setting-row.tsx";

const LOGOS: Partial<Record<DecisionsProvider, Logo>> = {
  [DecisionsProvider.Cloudflare]: { src: cloudflare, colored: true },
  [DecisionsProvider.OpenAI]: { src: openai, colored: false },
};

/**
 * The decisions providers, each opening with its key, its model and endpoint folded away, and
 * whether its model scores news and posts.
 */
export function DecisionsSettings() {
  const { t } = useTranslation();
  // The tile the user opened; until then, the provider in use.
  const [opened, setOpened] = useState<DecisionsProvider | null>(null);
  const settings = useQuery(decisionsSettingsQuery());
  const secrets = useQuery(secretsQuery());

  const setProvider = useMutation(
    orpc.settings.setDecisionsProvider.mutationOptions()
  );

  // Rebuilt per language so field errors come out localized.
  const schemas = useMemo(
    () => ({
      model: z
        .string()
        .trim()
        .min(1, { error: t("settings.decisions.model-required") })
        .max(200),
      baseURL: matching(
        endpointSchema,
        t("settings.decisions.base-url-invalid")
      ),
      accountId: z
        .string()
        .trim()
        .min(1, { error: t("settings.decisions.account-id-required") })
        .max(200),
    }),
    [t]
  );

  const failure = loadFailure(settings, secrets);

  if (failure) return <SectionLoadError {...failure} />;

  if (!settings.data || !secrets.data) return <LoadingState />;

  const { provider, providers } = settings.data;
  const { available, states } = secrets.data;

  const settingsOf = (id: DecisionsProvider) =>
    providers.find((each) => each.provider === id);

  const hasKey = (id: DecisionsProvider) =>
    states[DECISIONS_SECRETS[id]] === SecretState.Saved;

  const isReady = (id: DecisionsProvider) =>
    hasKey(id) && settingsOf(id)?.accountId !== null;

  const mark = (id: DecisionsProvider, className?: string) => (
    <LogoMark
      logo={LOGOS[id]}
      name={t(`settings.decisions.providers.${id}`)}
      className={className}
    />
  );

  /** Puts the provider that can now run in use while the one in use cannot. */
  const takeOver = async (id: DecisionsProvider) => {
    if (id !== provider && !isReady(provider))
      await setProvider.mutateAsync(id);
  };

  const rows = (each: DecisionsProviderSettings) => {
    const secret = DECISIONS_SECRETS[each.provider];
    const { model, baseURL } = each.defaults;

    return (
      <SettingsList>
        <ProviderUseRow
          mark={mark(each.provider)}
          name={t(`settings.decisions.providers.${each.provider}`)}
          description={t("settings.decisions.in-use-description")}
          inUse={each.provider === provider}
          ready={isReady(each.provider)}
          isPending={setProvider.isPending}
          onUse={() => setProvider.mutate(each.provider)}
        />
        <AppSecretRow
          secret={secret}
          state={states[secret]}
          available={available}
          onSaved={async () => {
            if (each.accountId !== null) await takeOver(each.provider);
          }}
        />
        {each.accountId === undefined ? null : (
          <TextSettingRow
            label={t("settings.decisions.account-id")}
            description={t("settings.decisions.account-id-description")}
            value={each.accountId ?? ""}
            isDefault={each.accountId === null}
            schema={schemas.accountId}
            onSave={async (next) => {
              await client.settings.setDecisionsAccountId(next);

              if (next !== null && hasKey(each.provider))
                await takeOver(each.provider);
            }}
          />
        )}
        <AdvancedRows
          changed={each.model !== model || each.baseURL !== baseURL}>
          <TextSettingRow
            label={t("settings.decisions.model")}
            description={t(
              `settings.decisions.model-descriptions.${each.provider}`
            )}
            value={each.model}
            isDefault={each.model === model}
            schema={schemas.model}
            onSave={(next) =>
              client.settings.setDecisionsModel({
                provider: each.provider,
                model: next,
              })
            }
          />
          <TextSettingRow
            label={t("settings.decisions.base-url")}
            description={t("settings.decisions.base-url-description")}
            value={each.baseURL}
            isDefault={each.baseURL === baseURL}
            schema={schemas.baseURL}
            onSave={(next) =>
              client.settings.setDecisionsBaseURL({
                provider: each.provider,
                baseURL: next,
              })
            }
          />
        </AdvancedRows>
      </SettingsList>
    );
  };

  return (
    <Section
      aria-label={t("settings.sections.decisions")}
      description={t("settings.decisions.description")}>
      <div className="flex flex-col gap-3">
        {available ? null : <SecretsUnavailable />}
        <ProviderTabs
          label={t("settings.decisions.providers-description")}
          selected={opened ?? provider}
          onOpen={setOpened}
          tiles={providers.map(({ provider: each }) => ({
            id: each,
            mark: mark(each, "size-5"),
            name: t(`settings.decisions.providers.${each}`),
            state: t(
              isReady(each)
                ? "settings.decisions.provider-states.ready"
                : hasKey(each)
                  ? "settings.decisions.provider-states.needs-account"
                  : "settings.decisions.provider-states.needs-key"
            ),
            tone: isReady(each) ? TileTone.Ready : TileTone.Incomplete,
            badge:
              each === provider ? t("settings.provider-use.in-use") : undefined,
          }))}
          panel={(id) => {
            const each = settingsOf(id);

            return each ? rows(each) : null;
          }}
        />
        <SaveError error={setProvider.error} />
      </div>
    </Section>
  );
}
