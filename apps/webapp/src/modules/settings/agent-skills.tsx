import { useState } from "react";

import { Alert, Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { partition } from "es-toolkit";
import { useTranslation } from "react-i18next";

import { SkillSource } from "@solyx/agent/skill-source";
import { AppLocation } from "@solyx/api/settings";
import type { AgentSkillInfo } from "@solyx/api/settings";
import { matchesFilter } from "@solyx/utils/search";

import { client, orpc } from "../../app/rpc.ts";
import { EnumToggle } from "../../components/enum-toggle.tsx";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { FilterField } from "../../components/filter-field.tsx";
import { SectionLoadError } from "../../components/load-error.tsx";
import { LoadingState } from "../../components/loading-state.tsx";
import { Section } from "../../components/section.tsx";

import {
  RowSwitch,
  SaveError,
  SettingsList,
  SettingsRow,
} from "./settings-list.tsx";
import { agentSkillsQuery } from "./settings-query.ts";

/** Which skills the list shows: those always offered, or the shared ones switched on one by one. */
const SkillScope = {
  Always: "always",
  Shared: "shared",
} as const;

type SkillScope = (typeof SkillScope)[keyof typeof SkillScope];

function SkillRow({
  skill,
  onOffer,
  isDisabled,
  error,
}: {
  skill: AgentSkillInfo;
  onOffer: (offered: boolean) => void;
  isDisabled: boolean;
  /** Why its switch was not saved. */
  error: Error | null;
}) {
  const { t } = useTranslation();

  return (
    <SettingsRow
      // A skill the user may ask for is shown as they would write it.
      label={
        <span className="font-mono text-xs">
          {skill.userInvocable ? `/${skill.name}` : skill.name}
        </span>
      }
      description={
        <span className="line-clamp-1" title={skill.description}>
          {skill.description}
        </span>
      }
      value={
        skill.source === SkillSource.Shared
          ? undefined
          : t(`settings.skills.sources.${skill.source}`)
      }
      actions={
        skill.source === SkillSource.Shared ? (
          <RowSwitch
            label={t("settings.skills.offer", { name: skill.name })}
            isSelected={skill.offered}
            isDisabled={isDisabled}
            onChange={onOffer}
          />
        ) : undefined
      }>
      <SaveError error={error} />
    </SettingsRow>
  );
}

/**
 * The playbooks the agent can read and the standing instructions it keeps: the user's own and the
 * built-ins are always offered, while skills shared with other agents wait to be switched on.
 */
export function AgentSkills() {
  const { t } = useTranslation();
  const { data, error, refetch } = useQuery(agentSkillsQuery());
  const [scope, setScope] = useState<SkillScope>(SkillScope.Always);
  const [filter, setFilter] = useState("");

  const offer = useMutation(orpc.settings.setSharedSkill.mutationOptions());

  const reveal = useMutation({
    mutationFn: () => client.settings.reveal(AppLocation.Skills),
  });

  if (error) {
    return <SectionLoadError error={error} onRetry={() => void refetch()} />;
  }

  if (!data) return <LoadingState />;

  const [shared, always] = partition(
    data.skills,
    (skill) => skill.source === SkillSource.Shared
  );

  // A filter searches every skill, so a match never hides behind the other scope.
  const filtering = filter.trim() !== "";

  const shown = filtering
    ? data.skills.filter((skill) =>
        matchesFilter(filter, skill.name, skill.description)
      )
    : scope === SkillScope.Shared && shared.length > 0
      ? shared
      : always;

  const row = (skill: AgentSkillInfo) => (
    <SkillRow
      key={skill.name}
      skill={skill}
      isDisabled={offer.isPending}
      error={offer.variables?.name === skill.name ? offer.error : null}
      onOffer={(enabled) => offer.mutate({ name: skill.name, enabled })}
    />
  );

  return (
    <Section
      aria-label={t("settings.sections.skills")}
      description={t("settings.skills.description", {
        skills: data.paths.skills,
        shared: data.paths.shared,
      })}
      action={
        <Button size="sm" variant="secondary" onPress={() => reveal.mutate()}>
          {t("settings.skills.open-folder")}
        </Button>
      }>
      <div className="flex flex-col gap-3">
        {data.warnings.length > 0 ? (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Title>{t("settings.skills.warnings-title")}</Alert.Title>
              <ul className="list-disc pl-4 text-xs text-muted">
                {data.warnings.map((warning) => (
                  <li key={warning} className="break-all">
                    {warning}
                  </li>
                ))}
              </ul>
            </Alert.Content>
          </Alert>
        ) : null}
        <SettingsList>
          <SettingsRow
            label={t("settings.skills.instructions")}
            description={t("settings.skills.instructions-description", {
              path: data.paths.instructions,
            })}
            value={
              data.instructions
                ? t("settings.skills.instructions-found", {
                    count: data.instructions.characters,
                  })
                : t("settings.skills.instructions-missing")
            }
          />
        </SettingsList>
        <div className="flex flex-wrap items-center gap-3">
          {shared.length > 0 && !filtering ? (
            <EnumToggle
              aria-label={t("settings.skills.scope-label")}
              options={Object.values(SkillScope)}
              value={scope}
              onChange={setScope}
              labelOf={(option) => (
                <>
                  {t(`settings.skills.scopes.${option}`)}
                  <span className="text-xs tabular-nums opacity-70">
                    {option === SkillScope.Always
                      ? always.length
                      : `${shared.filter((skill) => skill.offered).length}/${shared.length}`}
                  </span>
                </>
              )}
            />
          ) : null}
          <FilterField
            label={t("settings.skills.filter")}
            value={filter}
            onChange={setFilter}
            className="ml-auto w-56"
          />
        </div>
        {shown.length > 0 ? (
          <SettingsList>{shown.map(row)}</SettingsList>
        ) : (
          <p className="text-xs text-muted">
            {t("settings.skills.no-matches", { query: filter.trim() })}
          </p>
        )}
        {reveal.error ? (
          <ErrorAlert
            title={t("common.error-title")}
            description={reveal.error.message}
          />
        ) : null}
      </div>
    </Section>
  );
}
