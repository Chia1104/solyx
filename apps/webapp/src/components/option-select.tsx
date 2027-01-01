import type { ReactNode } from "react";

import {
  Description,
  FieldError,
  Label,
  ListBox,
  Select,
  cn,
} from "@heroui/react";

interface Option<Id extends string> {
  id: Id;
  label: string;
  /** Drawn before the label, in the list and in the field once chosen. */
  icon?: ReactNode;
}

/**
 * A select over a fixed list of options that calls `onChange` only when another one is chosen.
 * Without a visible `label` it needs an `aria-label`.
 */
export function OptionSelect<Id extends string>({
  options,
  value,
  onChange,
  label,
  description,
  errorMessage,
  "aria-label": ariaLabel,
  className,
  isDisabled,
  compact,
  quiet,
}: {
  options: Option<Id>[];
  value: NoInfer<Id>;
  onChange: (id: Id) => void;
  label?: string;
  description?: string;
  errorMessage?: string;
  "aria-label"?: string;
  className?: string;
  isDisabled?: boolean;
  compact?: boolean;
  /** Words and a chevron without the field around them, for a header. */
  quiet?: boolean;
}) {
  return (
    <Select
      aria-label={ariaLabel}
      className={className}
      value={value}
      isDisabled={isDisabled}
      isInvalid={errorMessage !== undefined}
      onChange={(key) => {
        const next = options.find((option) => option.id === key);

        if (next && next.id !== value) onChange(next.id);
      }}>
      {label === undefined ? null : <Label>{label}</Label>}
      <Select.Trigger
        className={cn(
          compact && "h-7 min-h-7 items-center py-0 ps-2.5 pe-7",
          quiet &&
            "border-transparent bg-transparent text-muted shadow-none data-hovered:bg-transparent data-hovered:text-foreground"
        )}>
        <Select.Value className="truncate text-[0.8125rem]" />
        <Select.Indicator />
      </Select.Trigger>
      {description === undefined ? null : (
        <Description>{description}</Description>
      )}
      <FieldError>{errorMessage}</FieldError>
      <Select.Popover className="min-w-[max(var(--trigger-width),9rem)]">
        <ListBox>
          {options.map((option) => (
            <ListBox.Item
              key={option.id}
              id={option.id}
              textValue={option.label}>
              {option.icon === undefined ? (
                option.label
              ) : (
                <span className="flex min-w-0 items-center gap-2">
                  {option.icon}
                  <span className="truncate">{option.label}</span>
                </span>
              )}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
