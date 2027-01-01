import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { Kbd, ListBox, SearchField } from "@heroui/react";
import {
  detectPlatform,
  useFormatForDisplay,
  useHotkey,
} from "@tanstack/react-hotkeys";
import type { Hotkey } from "@tanstack/react-hotkeys";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { partition } from "es-toolkit";
import { Autocomplete } from "react-aria-components";
import { useTranslation } from "react-i18next";

import { Locale } from "@solyx/api/settings";

import { Pane } from "../../app/layout-store.ts";
import { showPane } from "../../app/pane-peek.ts";
import { useSettingsOpen } from "../../app/settings-open.ts";
import { Icon } from "../../components/icon.tsx";
import { useSoughtStore } from "../../components/sought.ts";

import { SECTION_ICON } from "./section-icon.ts";
import { createSettingsSearch } from "./settings-index.ts";
import type { SettingMatch } from "./settings-index.ts";
import { agentSettingsQuery, externalAgentsQuery } from "./settings-query.ts";

const SETTINGS_SEARCH_HOTKEY: Hotkey = "Mod+F";

function useSettingsSearch() {
  const { i18n } = useTranslation();
  const { data: agent } = useQuery(agentSettingsQuery());
  const { data: externalAgents } = useQuery(externalAgentsQuery());
  const { language } = i18n;

  return useMemo(() => {
    const [listed, others] = partition(
      agent?.providers ?? [],
      (provider) => provider.listed
    );

    return createSettingsSearch({
      languages: [
        language,
        ...Object.values(Locale).filter((locale) => locale !== language),
      ].map((locale) => i18n.getFixedT(locale)),
      agentProviders: listed.map(({ name }) => name),
      otherAgentProviders: others.map(({ name }) => name),
      externalAgents: (externalAgents ?? []).map(({ name }) => name),
      isMac: detectPlatform() === "mac",
    });
  }, [i18n, language, agent, externalAgents]);
}

function Matches({
  matches,
  onOpen,
}: {
  matches: SettingMatch[];
  onOpen: (match: SettingMatch) => void;
}) {
  const { t } = useTranslation();

  return (
    <ListBox
      aria-label={t("settings.search.results")}
      items={matches}
      className="p-0"
      onAction={(key) => {
        const picked = matches.find(({ id }) => id === key);

        if (picked) onOpen(picked);
      }}>
      {({ id, section, name, place }) => (
        <ListBox.Item
          id={id}
          textValue={name}
          className="flex min-h-0 items-start gap-2 rounded-lg px-2.5 py-1.5 data-focus-visible:ring-0 data-focus-visible:ring-offset-0 data-focused:bg-foreground/10">
          <Icon
            icon={SECTION_ICON[section]}
            className="mt-0.5 shrink-0 text-muted"
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium">{name}</span>
            {place.length > 0 ? (
              <span className="truncate text-xs text-muted">
                {place.join(" · ")}
              </span>
            ) : null}
          </span>
        </ListBox.Item>
      )}
    </ListBox>
  );
}

/**
 * A search over every setting, whose matches take the place of `children`, the sections, while
 * there is something in its field. Opening one shows its row and keeps the matches, so the next
 * is a press away.
 */
export function SettingsSearch({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const formatForDisplay = useFormatForDisplay();
  const search = useSettingsSearch();
  const isOpen = useSettingsOpen();
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const seek = useSoughtStore((state) => state.seek);

  useHotkey(
    SETTINGS_SEARCH_HOTKEY,
    () => {
      showPane(Pane.Symbols);
      // A pane that was closed can take focus once it shows.
      requestAnimationFrame(() => field.current?.select());
    },
    { enabled: isOpen }
  );

  // The pane outlives the settings page, which opens on its sections each time.
  useEffect(() => {
    if (!isOpen) setQuery("");
  }, [isOpen]);

  const matches = search(query);

  const open = ({ section, target }: SettingMatch) => {
    seek(target === null ? null : { place: section, name: target });
    void navigate({ to: "/settings", search: { section }, replace: true });
  };

  return (
    <Autocomplete
      inputValue={query}
      onInputChange={(next) => {
        setQuery(next);
        seek(null);
      }}>
      <SearchField
        aria-label={t("settings.search.label")}
        className="mb-2 w-full">
        <SearchField.Group className="h-7 rounded-lg">
          <SearchField.SearchIcon />
          <SearchField.Input
            ref={field}
            className="min-w-0 px-2 text-[0.8125rem]"
            placeholder={t("settings.search.label")}
          />
          {query === "" ? (
            <Kbd className="mr-1 bg-transparent">
              <Kbd.Content>
                {formatForDisplay(SETTINGS_SEARCH_HOTKEY)}
              </Kbd.Content>
            </Kbd>
          ) : (
            <SearchField.ClearButton />
          )}
        </SearchField.Group>
      </SearchField>
      {query.trim() === "" ? (
        children
      ) : matches.length > 0 ? (
        <Matches matches={matches} onOpen={open} />
      ) : (
        <p className="px-2.5 py-4 text-sm text-muted">
          {t("settings.search.none", { query: query.trim() })}
        </p>
      )}
    </Autocomplete>
  );
}
