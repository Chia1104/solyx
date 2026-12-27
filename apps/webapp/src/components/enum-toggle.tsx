import type { ComponentProps, ReactNode } from "react";

import { ToggleButton, ToggleButtonGroup } from "@heroui/react";

import { SEGMENT_CHOICE } from "./segment.ts";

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
  labelOf: (option: T, index: number) => ReactNode;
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
      isDetached
      selectionMode="single"
      disallowEmptySelection
      size="sm"
      selectedKeys={value === undefined ? [] : [value]}
      onSelectionChange={(keys) => {
        const [key] = keys;
        const next = options.find((option) => option === key);

        if (next !== undefined) onChange(next);
      }}>
      {options.map((option, index) => (
        <ToggleButton
          key={option}
          id={option}
          variant="ghost"
          className={`flex-1 ${SEGMENT_CHOICE}`}>
          {labelOf(option, index)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
