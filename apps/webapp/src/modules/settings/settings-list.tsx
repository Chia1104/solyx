import { useState } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Disclosure, Switch } from "@heroui/react";
import { isString } from "es-toolkit";
import { useTranslation } from "react-i18next";

import { EnumToggle } from "../../components/enum-toggle.tsx";
import { ErrorAlert } from "../../components/error-alert.tsx";
import { OptionSelect } from "../../components/option-select.tsx";
import { UnfoldContext, useSought } from "../../components/sought.ts";

export function SettingsList({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col">{children}</ul>;
}

/**
 * One setting: what it is on the left, its current state and what can be done with it on the
 * right. `children` opens below the row, as an inline editor does.
 */
export function SettingsRow({
  label,
  name = isString(label) ? label : undefined,
  description,
  value,
  actions,
  children,
}: {
  label: ReactNode;
  /** What a search knows it by, where its label is more than words. */
  name?: string;
  description?: ReactNode;
  value?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const row = useSought<HTMLLIElement>(name);

  return (
    <li
      ref={row}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-md py-3 outline-none">
      {/* The value and the actions move under the words together where they would crowd them. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
          <span className="text-sm font-medium">{label}</span>
          {description ? (
            <span className="max-w-2xl text-xs text-pretty text-muted">
              {description}
            </span>
          ) : null}
        </div>
        {value || actions ? (
          <div className="ml-auto flex max-w-full min-w-0 items-center gap-4">
            {value ? (
              <div className="min-w-0 truncate text-right text-sm text-muted">
                {value}
              </div>
            ) : null}
            {actions ? (
              <div className="flex shrink-0 items-center gap-2">{actions}</div>
            ) : null}
          </div>
        ) : null}
      </div>
      {children}
    </li>
  );
}

/** A row's switch, whose label only a screen reader hears, since the row already shows what it sets. */
export function RowSwitch({
  label,
  isSelected,
  isDisabled,
  onChange,
}: {
  label: string;
  isSelected: boolean;
  isDisabled: boolean;
  onChange: (selected: boolean) => void;
}) {
  return (
    <Switch isSelected={isSelected} isDisabled={isDisabled} onChange={onChange}>
      {/* The field only frames the switch; Content is the label around the real input. */}
      <Switch.Content>
        <Switch.Control>
          <Switch.Thumb />
        </Switch.Control>
        <span className="sr-only">{label}</span>
      </Switch.Content>
    </Switch>
  );
}

/** A setting picked from a fixed list, the select named by its row; `children` opens below it. */
export function SelectRow<Id extends string>({
  label,
  description,
  children,
  ...select
}: Omit<
  ComponentProps<typeof OptionSelect<Id>>,
  "label" | "description" | "errorMessage" | "aria-label"
> & {
  label: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      actions={<OptionSelect aria-label={label} {...select} />}>
      {children}
    </SettingsRow>
  );
}

/** A setting of a few values, each in view; `children` opens below it. */
export function ToggleRow<T extends string>({
  label,
  description,
  children,
  ...toggle
}: Omit<
  ComponentProps<typeof EnumToggle<T>>,
  "aria-label" | "aria-labelledby" | "aria-describedby" | "words"
> & {
  label: string;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      actions={<EnumToggle aria-label={label} {...toggle} />}>
      {children}
    </SettingsRow>
  );
}

/**
 * Rows few people change, folded away below the ones everyone sets. They start unfolded where one
 * was `changed`, so what makes this computer differ is in view.
 */
export function AdvancedRows({
  changed = false,
  children,
}: {
  changed?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [unfolded, setUnfolded] = useState(changed);

  return (
    <li>
      <Disclosure isExpanded={unfolded} onExpandedChange={setUnfolded}>
        <Disclosure.Heading>
          <Disclosure.Trigger className="flex items-center gap-1 rounded-sm py-3 text-xs font-medium text-muted outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-focus">
            {t("settings.advanced")}
            <Disclosure.Indicator />
          </Disclosure.Trigger>
        </Disclosure.Heading>
        <Disclosure.Content>
          <UnfoldContext value={() => setUnfolded(true)}>
            <SettingsList>{children}</SettingsList>
          </UnfoldContext>
        </Disclosure.Content>
      </Disclosure>
    </li>
  );
}

/** Why a setting was not saved; nothing while its save has not failed. */
export function SaveError({ error }: { error: Error | null }) {
  const { t } = useTranslation();

  return error ? (
    <ErrorAlert title={t("settings.save-failed")} description={error.message} />
  ) : null;
}
