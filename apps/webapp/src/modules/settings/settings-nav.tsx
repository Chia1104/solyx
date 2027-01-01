import { useEffect } from "react";

import { Disclosure, DisclosureGroup, cn } from "@heroui/react";
import { Link, useMatch } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { SettingsSection } from "@solyx/api/settings-section";

import { Icon } from "../../components/icon.tsx";
import { PANE_LINK, PANE_LINK_ICON } from "../../components/pane-link.ts";

import { SECTION_ICON } from "./section-icon.ts";
import {
  FOOT_SECTIONS,
  GROUP_SECTIONS,
  SettingsGroup,
  TOP_SECTIONS,
  sectionGroup,
  useSettingsGroupsStore,
} from "./settings-groups.ts";
import { SettingsSearch } from "./settings-search.tsx";
import { useSetupState } from "./setup-state.ts";

const GROUPS = Object.values(SettingsGroup);

/** A section is a choice within the page, so opening one replaces the history entry. */
function SectionLink({
  section,
  missing = false,
}: {
  section: SettingsSection;
  /** The app lacks what this section sets up. */
  missing?: boolean;
}) {
  const { t } = useTranslation();

  return (
    <Link to="/settings" search={{ section }} replace className={PANE_LINK}>
      <Icon icon={SECTION_ICON[section]} className={PANE_LINK_ICON} />
      <span className="truncate">{t(`settings.sections.${section}`)}</span>
      {missing ? (
        <span className="ml-auto shrink-0 text-xs font-normal text-muted">
          {t("settings.not-set-up")}
        </span>
      ) : null}
    </Link>
  );
}

/**
 * The settings' sections under a search over their settings. Groups can collapse while their
 * current section stays open.
 */
export function SettingsNav() {
  const { t } = useTranslation();
  const closed = useSettingsGroupsStore((state) => state.closed);
  const setClosed = useSettingsGroupsStore((state) => state.setClosed);
  const open = useSettingsGroupsStore((state) => state.open);
  const ready = useSetupState();

  // Only what charts and the agent cannot run without, since the rest is the user's choice.
  const missing = new Set<SettingsSection>();

  if (ready.marketData === false) missing.add(SettingsSection.MarketData);

  if (ready.agent === false) missing.add(SettingsSection.Models);

  // The pane outlives the settings page, which is then not open.
  const section = useMatch({
    from: "/settings",
    shouldThrow: false,
    select: (match) => match.search.section,
  });

  // Opening a section, here or from a link elsewhere, opens its group.
  useEffect(() => {
    const group = section && sectionGroup(section);

    if (group) open(group);
  }, [section, open]);

  return (
    <nav aria-label={t("settings.title")} className="flex flex-col py-2">
      <SettingsSearch>
        {TOP_SECTIONS.map((each) => (
          <SectionLink key={each} section={each} />
        ))}
        <DisclosureGroup
          allowsMultipleExpanded
          expandedKeys={
            new Set(GROUPS.filter((group) => !closed.includes(group)))
          }
          onExpandedChange={(keys) =>
            setClosed(GROUPS.filter((group) => !keys.has(group)))
          }>
          {GROUPS.map((group) => (
            <Disclosure key={group} id={group}>
              <Disclosure.Heading>
                <Disclosure.Trigger
                  className={cn(
                    "mt-2 flex w-full items-center gap-2 rounded-lg px-2.5 pt-2 pb-1 text-xs font-medium text-muted outline-none hover:text-foreground focus-visible:bg-default",
                    closed.includes(group) &&
                      section !== undefined &&
                      GROUP_SECTIONS[group].includes(section) &&
                      "pb-2 text-foreground pane-selection"
                  )}>
                  <span className="truncate">
                    {t(`settings.groups.${group}`)}
                  </span>
                  <Disclosure.Indicator />
                </Disclosure.Trigger>
              </Disclosure.Heading>
              <Disclosure.Content>
                {GROUP_SECTIONS[group].map((each) => (
                  <SectionLink
                    key={each}
                    section={each}
                    missing={missing.has(each)}
                  />
                ))}
              </Disclosure.Content>
            </Disclosure>
          ))}
        </DisclosureGroup>
        <div className="mt-4">
          {FOOT_SECTIONS.map((each) => (
            <SectionLink key={each} section={each} />
          ))}
        </div>
      </SettingsSearch>
    </nav>
  );
}
