import type { ComponentProps, ReactNode } from "react";

import { Switch } from "@heroui/react";
import { useTranslation } from "react-i18next";

import { ErrorAlert } from "../../components/error-alert.tsx";
import { OptionSelect } from "../../components/option-select.tsx";

/** Settings as rows, which space alone parts, since the section's sheet holds them together. */
export function SettingsList({ children }: { children: ReactNode }) {
  return <ul className="flex flex-col">{children}</ul>;
}

/**
 * One setting: what it is on the left, its current state and what can be done with it on the
 * right. `children` opens below the row, as an inline editor does.
 */
export function SettingsRow({
  label,
  description,
  value,
  actions,
  children,
}: {
  label: ReactNode;
  description?: ReactNode;
  value?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 py-3">
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">{label}</span>
          {description ? (
            <span className="text-xs text-muted">{description}</span>
          ) : null}
        </div>
        {value ? (
          <div className="max-w-1/2 min-w-0 truncate text-right text-sm text-muted">
            {value}
          </div>
        ) : null}
        {actions ? (
          <div className="flex shrink-0 items-center gap-2">{actions}</div>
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

/** Why a setting was not saved; nothing while its save has not failed. */
export function SaveError({ error }: { error: Error | null }) {
  const { t } = useTranslation();

  return error ? (
    <ErrorAlert title={t("settings.save-failed")} description={error.message} />
  ) : null;
}
