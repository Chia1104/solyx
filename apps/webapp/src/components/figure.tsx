import type { ReactNode } from "react";

import { cn } from "@heroui/react";

/** A figure a section leads with, under what it is and over what it rests on, in a `dl`. */
export function Figure({
  label,
  detail,
  className,
  children,
}: {
  label: string;
  detail?: ReactNode;
  /** The figure's own, such as the colour of its direction. */
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted tabular-nums">{label}</dt>
      <dd className={cn("key-figure", className)}>{children}</dd>
      {detail ? (
        <dd className="text-xs text-muted tabular-nums">{detail}</dd>
      ) : null}
    </div>
  );
}
