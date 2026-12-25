import type { ComponentProps } from "react";

import { ToggleButton, ToggleButtonGroup } from "@heroui/react";

/**
 * One of an enum's values, as a row of toggles; none is on while `value` is unknown. It needs an
 * `aria-label` or `aria-labelledby`.
 */
export function EnumToggle<T extends string>({
  options,
  value,
  labelOf,
  onChange,
  ...group
}: {
  options: readonly T[];
  value: T | undefined;
  labelOf: (option: T) => string;
  onChange: (option: T) => void;
} & Pick<
  ComponentProps<typeof ToggleButtonGroup>,
  | "aria-label"
  | "aria-labelledby"
  | "aria-describedby"
  | "className"
  | "isDisabled"
>) {
  return (
    <ToggleButtonGroup
      {...group}
      selectionMode="single"
      disallowEmptySelection
      size="sm"
      selectedKeys={value === undefined ? [] : [value]}
      onSelectionChange={(keys) => {
        const [key] = keys;
        const next = options.find((option) => option === key);

        if (next !== undefined) onChange(next);
      }}>
      {options.map((option) => (
        <ToggleButton key={option} id={option} className="flex-1">
          {labelOf(option)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
