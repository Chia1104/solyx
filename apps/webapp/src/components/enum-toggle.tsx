import type { ComponentProps, ReactNode } from "react";

import { ToggleButton, ToggleButtonGroup, cn } from "@heroui/react";

import { SEGMENT_CHOICE, WORD_CHOICE } from "./segment.ts";

/**
 * One of an enum's values, as a row of toggles; none is on while `value` is unknown. It needs an
 * `aria-label` or `aria-labelledby`.
 */
export function EnumToggle<T extends string>({
  options,
  value,
  labelOf,
  onChange,
  words,
  className,
  ...group
}: {
  options: readonly T[];
  value: T | undefined;
  labelOf: (option: T, index: number) => ReactNode;
  onChange: (option: T) => void;
  /** Words alone, for a filter or a part of a page rather than a field. */
  words?: boolean;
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
      className={cn(words && "-mx-1 gap-2", className)}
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
          className={words ? WORD_CHOICE : `flex-1 ${SEGMENT_CHOICE}`}>
          {labelOf(option, index)}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
