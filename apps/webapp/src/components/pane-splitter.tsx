import { useRef } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

import { cn } from "@heroui/react";
import { clamp } from "es-toolkit";

const KEYBOARD_STEP = 16;

/** Set on `<html>` to the splitter's orientation while a pane is dragged, so transitions pause and the cursor holds. */
const PANE_RESIZING_ATTRIBUTE = "data-pane-resizing";

export const SplitterEdge = {
  /** The pane sits at the start (left or top), so the splitter is on its end edge. */
  Start: "start",
  End: "end",
} as const;

export type SplitterEdge = (typeof SplitterEdge)[keyof typeof SplitterEdge];

/** The way the splitter's line runs: vertical between columns, horizontal between rows. */
export const SplitterOrientation = {
  Vertical: "vertical",
  Horizontal: "horizontal",
} as const;

export type SplitterOrientation =
  (typeof SplitterOrientation)[keyof typeof SplitterOrientation];

const KEYS: Record<SplitterOrientation, { back: string; forward: string }> = {
  [SplitterOrientation.Vertical]: { back: "ArrowLeft", forward: "ArrowRight" },
  [SplitterOrientation.Horizontal]: { back: "ArrowUp", forward: "ArrowDown" },
};

const ORIENTATION_CLASS: Record<
  SplitterOrientation,
  { area: string; line: string }
> = {
  [SplitterOrientation.Vertical]: {
    area: "inset-y-0 w-2 cursor-col-resize",
    line: "inset-y-0 w-px mask-y-from-80% group-focus-visible:w-0.5",
  },
  [SplitterOrientation.Horizontal]: {
    area: "inset-x-0 h-2 cursor-row-resize",
    line: "inset-x-0 h-px mask-x-from-80% group-focus-visible:h-0.5",
  },
};

/** The line lies on the pane's side of the edge, over the hairline that parts the panes at rest. */
const EDGE_CLASS: Record<
  SplitterOrientation,
  Record<SplitterEdge, { area: string; line: string }>
> = {
  [SplitterOrientation.Vertical]: {
    [SplitterEdge.Start]: { area: "right-0", line: "right-1/2" },
    [SplitterEdge.End]: { area: "left-0", line: "left-1/2" },
  },
  [SplitterOrientation.Horizontal]: {
    [SplitterEdge.Start]: { area: "bottom-0", line: "bottom-1/2" },
    [SplitterEdge.End]: { area: "top-0", line: "top-1/2" },
  },
};

/**
 * The edge between two panes, dragged or moved with the arrow keys. A drag previews sizes without rendering and
 * commits once on release.
 */
export function PaneSplitter({
  orientation = SplitterOrientation.Vertical,
  edge,
  label,
  controls,
  size,
  min,
  maxSize,
  onPreview,
  onCommit,
  onReset,
  className,
}: {
  /** @default SplitterOrientation.Vertical */
  orientation?: SplitterOrientation;
  edge: SplitterEdge;
  label: string;
  /** The id of the pane it resizes. */
  controls: string;
  /** The pane's width, or its height when the splitter is horizontal. */
  size: number;
  min: number;
  /** Read when a resize starts, since the room left depends on the window and the other panes. */
  maxSize: () => number;
  onPreview: (size: number) => void;
  onCommit: (size: number) => void;
  onReset: () => void;
  /** Places it otherwise than over the pane's own edge, such as across a rule. */
  className?: string;
}) {
  const drag = useRef<{
    start: number;
    startSize: number;
    max: number;
    size: number;
  } | null>(null);

  // Moving toward the view beside it grows the pane on either side.
  const direction = edge === SplitterEdge.Start ? 1 : -1;

  const pointer = (event: PointerEvent) =>
    orientation === SplitterOrientation.Vertical
      ? event.clientX
      : event.clientY;

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;

    if (!current) return;

    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    document.documentElement.removeAttribute(PANE_RESIZING_ATTRIBUTE);
    onCommit(current.size);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const max = maxSize();
    const { back, forward } = KEYS[orientation];

    const next = {
      [back]: size - KEYBOARD_STEP * direction,
      [forward]: size + KEYBOARD_STEP * direction,
      Home: min,
      End: max,
    }[event.key];

    if (next === undefined) return;

    event.preventDefault();
    onCommit(clamp(next, min, max));
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={orientation}
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={min}
      aria-valuemax={maxSize()}
      aria-valuenow={size}
      className={cn(
        "group absolute z-20 touch-none outline-none",
        ORIENTATION_CLASS[orientation].area,
        EDGE_CLASS[orientation][edge].area,
        className
      )}
      onPointerDown={(event) => {
        if (event.button !== 0) return;

        event.currentTarget.setPointerCapture(event.pointerId);
        document.documentElement.setAttribute(
          PANE_RESIZING_ATTRIBUTE,
          orientation
        );
        drag.current = {
          start: pointer(event),
          startSize: size,
          max: maxSize(),
          size,
        };
      }}
      onPointerMove={(event) => {
        const current = drag.current;

        if (!current) return;

        current.size = Math.round(
          clamp(
            current.startSize + (pointer(event) - current.start) * direction,
            min,
            current.max
          )
        );
        onPreview(current.size);
      }}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}>
      <div
        className={cn(
          "absolute transition-colors group-hover:bg-foreground/30 group-focus-visible:bg-accent group-active:bg-foreground/30",
          ORIENTATION_CLASS[orientation].line,
          EDGE_CLASS[orientation][edge].line
        )}
      />
    </div>
  );
}
