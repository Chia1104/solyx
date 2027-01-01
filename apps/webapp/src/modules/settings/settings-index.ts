import type { ParseKeys, TFunction } from "i18next";

import { AgentThinking } from "@solyx/agent/providers";
import { Palette } from "@solyx/api/palette";
import {
  FubonFile,
  PictureSetting,
  PriceColors,
  Secret,
  Theme,
  WindowBackground,
  taiwanMarketDataSourceSchema,
} from "@solyx/api/settings";
import { SettingsSection } from "@solyx/api/settings-section";
import { StoredData } from "@solyx/api/storage";
import { DecisionMode, MagiUnit } from "@solyx/core/council";
import { Currency } from "@solyx/core/market";
import { NewsVoice } from "@solyx/core/news";
import { CollectionJob } from "@solyx/core/schedule";
import { DecisionsProvider } from "@solyx/decisions/provider";
import { EmbeddingsProvider } from "@solyx/embeddings/provider";
import { matchesFilter } from "@solyx/utils/search";
import { WebSearchProvider } from "@solyx/web-search/provider";

import { sectionGroup } from "./settings-groups.ts";

/** One thing's name in each of the app's languages, the one shown first. */
type Name = string[];

interface Setting {
  /** What its row, tile or titled part of the page is named, which is how the page finds it. */
  name: Name;
  /** The choices it offers, and the rows that show only under one of them. */
  words?: Name[];
  /** What people call it that the page does not say. */
  also?: Name;
  /** The titled part of its section, where its name alone could mean another setting. */
  part?: Name;
}

interface SectionSettings {
  /** What the section holds under names that say too little on their own, such as a key. */
  words?: Name[];
  also?: Name;
  settings: Setting[];
}

export interface SettingMatch {
  id: string;
  section: SettingsSection;
  name: string;
  /** Where it is, and the choice or row that matched where its name did not. */
  place: string[];
  /** What its page is to show; `null` opens the section alone. */
  target: string | null;
}

interface Context {
  /** The language shown, then the others, so a name is found in any. */
  languages: TFunction[];
  /** The model providers shown as tiles, by name. */
  agentProviders: string[];
  /** Those the user can still add. */
  otherAgentProviders: string[];
  /** The agents of their own a conversation may run on, by name. */
  externalAgents: string[];
  isMac: boolean;
}

/**
 * Every setting by section. A name has to be the one its row shows, and a row only some choice
 * brings up is a word of the setting that offers it, so opening a match always lands on a row.
 */
function settingsBySection({
  languages,
  agentProviders,
  otherAgentProviders,
  externalAgents,
  isMac,
}: Context): Record<SettingsSection, SectionSettings> {
  const name = (key: ParseKeys): Name => languages.map((t) => t(key));

  const secret = (id: Secret) => name(`settings.secrets.${id}.label`);

  const newConversation = name("settings.agent.default-title");

  return {
    [SettingsSection.General]: {
      settings: [
        {
          name: name("settings.theme"),
          words: Object.values(Theme).map((id) =>
            name(`settings.themes.${id}`)
          ),
          also: name("settings.search.also.theme"),
        },
        {
          name: name("settings.background"),
          words: [
            ...Object.values(WindowBackground).map((id) =>
              name(`settings.backgrounds.${id}`)
            ),
            name("settings.picture"),
            ...Object.values(PictureSetting).map((id) =>
              name(`settings.picture-look.${id}`)
            ),
          ],
          also: name("settings.search.also.background"),
        },
        {
          name: name("settings.palette"),
          words: Object.values(Palette).map((id) =>
            name(`settings.palettes.${id}`)
          ),
          also: name("settings.search.also.palette"),
        },
        {
          name: name("settings.price-colors"),
          words: Object.values(PriceColors).map((id) =>
            name(`settings.price-colors-options.${id}`)
          ),
        },
        { name: name("settings.corner-radius") },
        { name: name("settings.language") },
        { name: name("settings.time-zone") },
        {
          name: name(
            isMac
              ? "settings.tray.show-menu-bar"
              : "settings.tray.show-system-tray"
          ),
          words: [name("settings.tray.title")],
        },
        ...(isMac ? [{ name: name("settings.tray.hide-dock") }] : []),
        { name: name("onboarding.restart.label") },
      ],
    },
    [SettingsSection.MarketData]: {
      settings: [
        {
          name: name("settings.market-data.source-title"),
          words: [
            ...taiwanMarketDataSourceSchema.options.map((id) =>
              name(`settings.market-data.sources.${id}`)
            ),
            secret(Secret.FugleApiKey),
            name("settings.fugle.plan"),
          ],
        },
        {
          name: name("settings.longbridge.label"),
          words: [name("settings.market-data.us-title")],
        },
        {
          name: secret(Secret.FinMindToken),
          words: [
            name("settings.fundamentals.title"),
            name("settings.finmind.plan"),
          ],
        },
      ],
    },
    [SettingsSection.Brokers]: {
      words: [name("settings.brokers.fubon")],
      settings: [
        { name: name("settings.fubon.connection") },
        ...Object.values(FubonFile).map((id) => ({
          name: name(`settings.fubon.files.${id}.label`),
        })),
        { name: secret(Secret.FubonPersonalId) },
        { name: secret(Secret.FubonApiKey) },
        { name: secret(Secret.FubonCertPassword) },
      ],
    },
    [SettingsSection.Orders]: {
      settings: [
        {
          name: name("settings.trading.broker"),
          words: [
            name("settings.trading.brokers.paper"),
            name("settings.trading.brokers.fubon"),
          ],
        },
        { name: name("proposals.lock.label") },
        ...Object.values(Currency).map((currency) => ({
          name: languages.map((t) =>
            t("settings.trading.max-daily-loss", { currency })
          ),
        })),
        {
          name: name("mandate.title"),
          also: name("settings.search.also.mandate"),
        },
      ],
    },
    [SettingsSection.Models]: {
      words: [
        name("settings.agent.auths.api-key"),
        name("settings.agent.auth"),
        name("settings.agent.endpoint"),
      ],
      settings: [
        ...agentProviders.map((provider) => ({ name: [provider] })),
        {
          name: name("settings.agent.add-provider"),
          words: otherAgentProviders.map((provider) => [provider]),
        },
        { name: name("settings.agent.model"), part: newConversation },
        {
          name: name("settings.agent.thinking"),
          words: Object.values(AgentThinking).map((id) =>
            name(`settings.agent.thinkings.${id}`)
          ),
          part: newConversation,
        },
        { name: name("settings.agent.title-model"), part: newConversation },
        {
          name: name("settings.agent.decision-mode"),
          words: [
            ...Object.values(DecisionMode).map((id) =>
              name(`settings.agent.decision-modes.${id}`)
            ),
            ...Object.values(MagiUnit).map((id) =>
              name(`settings.agent.magi.units.${id}`)
            ),
          ],
          part: newConversation,
        },
        {
          name: name("settings.external-agents.title"),
          words: externalAgents.map((agent) => [agent]),
        },
      ],
    },
    [SettingsSection.Skills]: {
      settings: [{ name: name("settings.skills.instructions") }],
    },
    [SettingsSection.Mcp]: {
      words: [name("settings.mcp.title"), name("settings.mcp.open-file")],
      settings: [],
    },
    [SettingsSection.Memory]: {
      settings: [{ name: name("settings.memory.enabled") }],
    },
    [SettingsSection.Schedules]: {
      settings: Object.values(CollectionJob).map((id) => ({
        name: name(`settings.schedules.collections.${id}.title`),
      })),
    },
    [SettingsSection.WebSearch]: {
      words: [name("settings.web-search.key")],
      settings: Object.values(WebSearchProvider).map((id) => ({
        name: name(`settings.web-search.providers.${id}`),
      })),
    },
    [SettingsSection.Decisions]: {
      words: [
        secret(Secret.DecisionsApiKey),
        secret(Secret.CloudflareApiKey),
        name("settings.decisions.account-id"),
      ],
      settings: [
        ...Object.values(DecisionsProvider).map((id) => ({
          name: name(`settings.decisions.providers.${id}`),
        })),
        { name: name("settings.decisions.model") },
        { name: name("settings.decisions.base-url") },
      ],
    },
    [SettingsSection.Embeddings]: {
      settings: [
        { name: name("settings.embeddings.enabled") },
        {
          name: name("settings.embeddings.provider"),
          words: [
            ...Object.values(EmbeddingsProvider).map((id) =>
              name(`settings.embeddings.providers.${id}`)
            ),
            secret(Secret.EmbeddingsApiKey),
            name("settings.embeddings.base-url"),
          ],
        },
        { name: name("settings.embeddings.model") },
      ],
    },
    [SettingsSection.CodeExecution]: {
      settings: [
        {
          name: name("settings.code-execution.shell"),
          also: name("settings.search.also.shell"),
        },
        { name: name("settings.code-execution.sandbox") },
      ],
    },
    [SettingsSection.Devices]: {
      also: name("settings.search.also.devices"),
      settings: [
        {
          name: name("settings.devices.enabled"),
          words: [
            name("settings.devices.address"),
            name("settings.devices.pair"),
          ],
        },
      ],
    },
    [SettingsSection.Storage]: {
      settings: [
        ...Object.values(StoredData).map((id) => ({
          name: name(`settings.storage.${id}.title`),
          also: name("settings.search.also.stored"),
        })),
        {
          name: name("settings.storage.news.retention-title"),
          words: Object.values(NewsVoice).map((id) =>
            name(`settings.storage.news.kept.${id}`)
          ),
        },
      ],
    },
    [SettingsSection.Backup]: {
      settings: [
        {
          name: name("settings.backup.destination.title"),
          also: name("settings.search.also.bucket"),
        },
        { name: name("settings.backup.destination.endpoint") },
        { name: name("settings.backup.destination.region") },
        { name: name("settings.backup.destination.bucket") },
        { name: name("settings.backup.destination.prefix") },
        { name: secret(Secret.BackupAccessKeyId) },
        { name: secret(Secret.BackupSecretAccessKey) },
        { name: secret(Secret.BackupPassphrase) },
        { name: name("settings.backup.now.automatic") },
        { name: name("settings.backup.now.every") },
        { name: name("settings.backup.now.last") },
        { name: name("settings.backup.restore.title") },
      ],
    },
    [SettingsSection.Observability]: {
      also: name("settings.search.also.telemetry"),
      settings: [
        {
          name: name("settings.telemetry.endpoint"),
          words: [name("settings.telemetry.title")],
        },
        { name: secret(Secret.OtlpHeaders) },
      ],
    },
    [SettingsSection.About]: {
      also: name("settings.search.also.version"),
      settings: [
        { name: name("updates.automatic") },
        { name: name("updates.title") },
        { name: name("crash-reports.send") },
        { name: name("settings.about.data") },
        { name: name("settings.about.config") },
        {
          name: name("legal.title"),
          words: [name("legal.terms"), name("legal.privacy")],
        },
        {
          name: name("settings.about.system"),
          words: [
            name("settings.about.os"),
            name("settings.about.electron"),
            name("settings.about.chromium"),
            name("settings.about.node"),
            name("settings.about.license"),
          ],
        },
      ],
    },
  };
}

/** What a search reads of one match, with where its name is looked for before its other words. */
interface Entry extends SettingMatch {
  names: Name;
  words: Name[];
  also: Name;
  /** Its section and part, which narrow a search but never answer one on their own. */
  within: Name[];
  /** What else its section holds, which narrows a search too, after the others. */
  beside: Name[];
}

const shown = (name: Name) => name[0] ?? "";

// So short a word is in too many others, as "id" is in "Longbridge", so it has to start one.
const SHORT_WORD = /^[a-z0-9]{1,2}$/u;

const WORDS = /[^\p{Script=Latin}\p{N}]+/u;

function says(names: Name, term: string): boolean {
  return SHORT_WORD.test(term)
    ? names.some((name) =>
        name
          .toLocaleLowerCase()
          .split(WORDS)
          .some((word) => word.startsWith(term))
      )
    : matchesFilter(term, ...names);
}

/** How well an entry answers, the lowest best; `null` where it does not. */
function rank(entry: Entry, query: string, terms: string[]): number | null {
  const { names, words, also, within, beside } = entry;
  const own = [names, ...words, also];

  const isIn = (places: Name[]) => (term: string) =>
    places.some((place) => says(place, term));

  if (!terms.some(isIn(own))) return null;

  if (names.some((name) => name.toLocaleLowerCase().startsWith(query)))
    return 0;

  const places = [[names], [...own, ...within], [...own, ...within, ...beside]];
  const order = places.findIndex((place) => terms.every(isIn(place)));

  return order === -1 ? null : order + 1;
}

/**
 * Finds settings by their names, their choices and what else people call them, in any of the
 * app's languages; every word typed has to match, and a setting's own name comes first.
 */
export function createSettingsSearch(
  context: Context
): (query: string) => SettingMatch[] {
  const [t] = context.languages;
  const sections = settingsBySection(context);

  const entries = Object.values(SettingsSection).flatMap((section): Entry[] => {
    const { words = [], also = [], settings } = sections[section];
    const group = sectionGroup(section);

    const names = context.languages.map((each) =>
      each(`settings.sections.${section}`)
    );

    return [
      {
        id: section,
        section,
        name: shown(names),
        target: null,
        names,
        words,
        also,
        within: [],
        beside: [],
        place: group && t ? [t(`settings.groups.${group}`)] : [],
      },
      ...settings.map((setting, index) => ({
        id: `${section}-${index}`,
        section,
        name: shown(setting.name),
        target: shown(setting.name),
        names: setting.name,
        words: setting.words ?? [],
        also: setting.also ?? [],
        within: [names, setting.part ?? []],
        beside: words,
        place: [shown(names), ...(setting.part ? [shown(setting.part)] : [])],
      })),
    ];
  });

  return (typed) => {
    const query = typed.trim().toLocaleLowerCase();
    const terms = query.split(/\s+/u).filter(Boolean);

    if (terms.length === 0) return [];

    return entries
      .flatMap((entry) => {
        const order = rank(entry, query, terms);

        return order === null ? [] : [{ entry, order }];
      })
      .toSorted((a, b) => a.order - b.order)
      .map(({ entry: { id, section, name, target, place, names, words } }) => {
        const unnamed = terms.find((term) => !says(names, term));

        const word =
          unnamed === undefined
            ? undefined
            : words.find((each) => says(each, unnamed));

        return {
          id,
          section,
          name,
          target,
          place: word ? [...place, shown(word)] : place,
        };
      });
  };
}
