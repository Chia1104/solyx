import type { ReactNode } from "react";

import { Slider } from "@heroui/react";

import { SettingsRow } from "./settings-list.tsx";

/** A whole number the user drags to: each step previews it, and letting go saves it. */
export function SliderRow({
  label,
  description,
  output,
  min,
  max,
  value,
  onPreview,
  onSave,
  action,
  children,
}: {
  label: string;
  description?: ReactNode;
  /** The value as it is read, with its unit. */
  output: string;
  min: number;
  max: number;
  value: number;
  onPreview: (next: number) => void;
  onSave: (next: number) => void;
  /** What ends the row, such as going back to the default. */
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <SettingsRow
      label={label}
      description={description}
      value={<span className="tabular-nums">{output}</span>}
      actions={
        <>
          <Slider
            aria-label={label}
            className="w-44"
            minValue={min}
            maxValue={max}
            step={1}
            value={value}
            onChange={(next) => {
              if (!Array.isArray(next)) onPreview(next);
            }}
            onChangeEnd={(next) => {
              if (!Array.isArray(next)) onSave(next);
            }}>
            {/* Its ends are half the thumb wide, so the thumb stops at them and they round off the fill. */}
            <Slider.Track className="h-3 rounded-full border-x-8">
              <Slider.Fill />
              <Slider.Thumb className="size-4 rounded-full after:size-3 after:rounded-full" />
            </Slider.Track>
          </Slider>
          {action}
        </>
      }>
      {children}
    </SettingsRow>
  );
}
