import { useTranslation } from "react-i18next";

import { quarterOf } from "@solyx/core/fundamentals";

import { TILE_GRID, Tile, useTrendText } from "./trend-tile.tsx";

/** A line of a listing's filings over its quarters. */
export interface FiledLine<Quarter> {
  label: string;
  of: (quarter: Quarter) => number | null;
  format: Intl.NumberFormat;
  /** What the newest quarter's figure is set beside. */
  note?: (quarter: Quarter) => string | null;
}

/** A tile for each line that some quarter reports, and the names of those none does. */
export function FiledTiles<Quarter>({
  quarters,
  endOf,
  lines,
}: {
  /** Oldest first. */
  quarters: readonly Quarter[];
  /** The quarter's last day. */
  endOf: (quarter: Quarter) => string;
  lines: readonly FiledLine<Quarter>[];
}) {
  const { t, i18n } = useTranslation();
  const { titled } = useTrendText();
  const newest = quarters.at(-1);

  if (newest === undefined) return null;

  const periodOf = (quarter: Quarter) =>
    t("fundamentals.trends.quarter", quarterOf(endOf(quarter)));

  const reported = lines.filter(({ of }) =>
    quarters.some((quarter) => of(quarter) !== null)
  );

  const missing = lines.filter((line) => !reported.includes(line));

  return (
    <div className="flex flex-col gap-4">
      <div className={TILE_GRID}>
        {reported.map(({ label, of, format, note }) => {
          const shown = (quarter: Quarter) => {
            const value = of(quarter);

            return value === null ? "–" : format.format(value);
          };

          return (
            <Tile
              key={label}
              label={label}
              figure={shown(newest)}
              note={[periodOf(newest), note?.(newest)]
                .filter(Boolean)
                .join(" · ")}
              marks={quarters.map((quarter) => ({
                key: periodOf(quarter),
                figure: of(quarter),
                title: titled(periodOf(quarter), shown(quarter)),
              }))}
            />
          );
        })}
      </div>
      {missing.length > 0 ? (
        <p className="text-xs text-muted">
          {t("fundamentals.financials.unreported", {
            lines: new Intl.ListFormat(i18n.language, {
              type: "conjunction",
            }).format(missing.map(({ label }) => label)),
          })}
        </p>
      ) : null}
    </div>
  );
}
