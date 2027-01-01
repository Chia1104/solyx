import { useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";

import { isChartRemoved, useChart } from "./chart.tsx";

/** Children laid over pane `pane` from its top edge, kept there as panes come, go and are dragged. */
export function PaneOverlay({
  pane,
  children,
}: {
  pane: number;
  children: ReactNode;
}) {
  const chart = useChart();
  const [top, setTop] = useState<number | null>(null);

  useLayoutEffect(() => {
    const watched = new Set<Element>();
    let frame = 0;

    const place = () => {
      if (isChartRemoved(chart)) return;

      const elements = chart.panes().map((each) => each.getHTMLElement());

      // A pane's edge moves only as one above it changes height, so every pane is watched.
      for (const element of elements) {
        if (!element || watched.has(element)) continue;

        watched.add(element);
        observer.observe(element);
      }

      const element = elements[pane];

      // The chart lays a new pane out on its next frame.
      if (!element) {
        frame = requestAnimationFrame(place);

        return;
      }

      setTop(
        element.getBoundingClientRect().top -
          chart.chartElement().getBoundingClientRect().top
      );
    };

    const observer = new ResizeObserver(place);

    place();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [chart, pane]);

  if (top === null) return null;

  return (
    <div
      style={{
        position: "absolute",
        insetInline: 0,
        top,
        zIndex: 10,
        pointerEvents: "none",
      }}>
      {children}
    </div>
  );
}
