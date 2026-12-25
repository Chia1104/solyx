import type { CSSProperties, ReactNode } from "react";

import { Tooltip, cn } from "@heroui/react";
import { Focusable, Pressable } from "react-aria-components";

const TOOLTIP_DELAY = 150;

/**
 * One mark of a chart: an image named `label`, whose tooltip says `tooltip`, or the label where
 * none is given. Given `onPress`, it is a toggle button instead, `pressed` its state. It fills its
 * positioned box unless `className` places it.
 */
export function ChartMark({
  label,
  tooltip,
  className,
  style,
  children,
  pressed,
  onPress,
}: {
  label: string;
  tooltip?: ReactNode;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  pressed?: boolean;
  onPress?: () => void;
}) {
  const mark = {
    "aria-label": label,
    className: cn(
      "group/mark absolute inset-0 rounded-[3px] outline-none hover:bg-default focus-visible:bg-default focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-inset",
      className
    ),
    style,
  };

  return (
    <Tooltip delay={TOOLTIP_DELAY}>
      {onPress ? (
        <Pressable onPress={onPress}>
          <span
            role="button"
            tabIndex={0}
            aria-pressed={pressed ?? false}
            {...mark}
            className={cn(mark.className, "cursor-pointer")}>
            {children}
          </span>
        </Pressable>
      ) : (
        <Focusable>
          <span role="img" {...mark}>
            {children}
          </span>
        </Focusable>
      )}
      <Tooltip.Content className="flex flex-col gap-1 tabular-nums">
        {tooltip ?? label}
      </Tooltip.Content>
    </Tooltip>
  );
}
