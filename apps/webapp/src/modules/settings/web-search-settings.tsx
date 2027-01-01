import { useState } from "react";

import exa from "@lobehub/icons-static-svg/icons/exa.svg?no-inline";
import firecrawl from "@lobehub/icons-static-svg/icons/firecrawl-color.svg?no-inline";
import tavily from "@lobehub/icons-static-svg/icons/tavily-color.svg?no-inline";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { SecretState } from "@solyx/api/settings";
import { WebSearchProvider } from "@solyx/web-search/provider";

import { client, orpc } from "../../app/rpc.ts";
import { SectionLoadError, loadFailure } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { LogoMark } from "../../components/logo-mark.tsx";
import type { Logo } from "../../components/logo-mark.tsx";
import { Section } from "../../components/section.tsx";

import { ProviderTabs, ProviderUseRow, TileTone } from "./provider-tile.tsx";
import { SecretRow, SecretsUnavailable } from "./secret-row.tsx";
import { SaveError, SettingsList } from "./settings-list.tsx";
import { secretsQuery, webSearchSettingsQuery } from "./settings-query.ts";

const LOGOS: Record<WebSearchProvider, Logo> = {
  [WebSearchProvider.Firecrawl]: { src: firecrawl, colored: true },
  [WebSearchProvider.Exa]: { src: exa, colored: false },
  [WebSearchProvider.Tavily]: { src: tavily, colored: true },
};

/**
 * The web search vendors, each opening with its key and whether the news and the agent search
 * through it. A key saved while the vendor in use has none puts its own vendor in use.
 */
export function WebSearchSettings() {
  const { t } = useTranslation();
  // The tile the user opened; until then, the vendor in use.
  const [opened, setOpened] = useState<WebSearchProvider | null>(null);
  const settings = useQuery(webSearchSettingsQuery());
  const secrets = useQuery(secretsQuery());

  const setProvider = useMutation(
    orpc.settings.setWebSearchProvider.mutationOptions()
  );

  const failure = loadFailure(settings, secrets);

  if (failure) return <SectionLoadError {...failure} />;

  if (!settings.data || !secrets.data) return <LoadingState />;

  const { provider, keys } = settings.data;
  const { available } = secrets.data;
  const keyLabel = t("settings.web-search.key");

  const isReady = (each: WebSearchProvider) => keys[each] === SecretState.Saved;

  const mark = (each: WebSearchProvider, className?: string) => (
    <LogoMark
      logo={LOGOS[each]}
      name={t(`settings.web-search.providers.${each}`)}
      className={className}
    />
  );

  return (
    <Section
      aria-label={t("settings.sections.web-search")}
      description={t("settings.web-search.description")}>
      <div className="flex flex-col gap-3">
        {available ? null : <SecretsUnavailable />}
        <ProviderTabs
          label={t("settings.web-search.providers-description")}
          selected={opened ?? provider}
          onOpen={setOpened}
          tiles={Object.values(WebSearchProvider).map((each) => ({
            id: each,
            mark: mark(each, "size-5"),
            name: t(`settings.web-search.providers.${each}`),
            state: t(
              isReady(each)
                ? "settings.web-search.provider-states.ready"
                : "settings.web-search.provider-states.needs-key"
            ),
            tone: isReady(each) ? TileTone.Ready : TileTone.Incomplete,
            badge:
              each === provider ? t("settings.provider-use.in-use") : undefined,
          }))}
          panel={(each) => (
            <SettingsList>
              <ProviderUseRow
                mark={mark(each)}
                name={t(`settings.web-search.providers.${each}`)}
                description={t("settings.web-search.in-use-description")}
                inUse={each === provider}
                ready={isReady(each)}
                isPending={setProvider.isPending}
                onUse={() => setProvider.mutate(each)}
              />
              <SecretRow
                label={keyLabel}
                fieldLabel={keyLabel}
                description={t(`settings.web-search.key-hints.${each}`)}
                state={keys[each]}
                available={available}
                onSave={async (value) => {
                  await client.settings.saveWebSearchKey({
                    provider: each,
                    value,
                  });

                  if (each !== provider && !isReady(provider))
                    await setProvider.mutateAsync(each);
                }}
                onRemove={() => client.settings.deleteWebSearchKey(each)}
              />
            </SettingsList>
          )}
        />
        <SaveError error={setProvider.error} />
      </div>
    </Section>
  );
}
