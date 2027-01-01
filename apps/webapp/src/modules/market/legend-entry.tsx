/** A line's name and value in a chart's legend, marked with the line's colour where it has one. */
export function LegendEntry({
  label,
  color,
  value,
}: {
  label?: string;
  color?: string;
  value?: string;
}) {
  return (
    <span className="flex items-center gap-1">
      {color ? (
        <span
          aria-hidden
          className="h-0.5 w-2 rounded-full"
          style={{ background: color }}
        />
      ) : null}
      {label ? <span className="text-muted">{label}</span> : null}
      {value}
    </span>
  );
}
