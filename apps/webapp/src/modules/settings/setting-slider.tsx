import { Label, Slider } from "@heroui/react";

/** A whole number the user drags to: each step previews it, and letting go saves it. */
export function SettingSlider({
  label,
  output,
  min,
  max,
  value,
  onPreview,
  onSave,
}: {
  label: string;
  /** The value as it is read, with its unit. */
  output: string;
  min: number;
  max: number;
  value: number;
  onPreview: (next: number) => void;
  onSave: (next: number) => void;
}) {
  return (
    <Slider
      className="max-w-xs min-w-0 gap-2"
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
      <Label>{label}</Label>
      <Slider.Output>{output}</Slider.Output>
      <Slider.Track className="h-3 border-x-2">
        <Slider.Fill />
        <Slider.Thumb className="size-4 rounded-full after:size-3 after:rounded-full" />
      </Slider.Track>
    </Slider>
  );
}
