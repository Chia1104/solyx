import { useId } from "react";
import type { ReactNode } from "react";

/** A page section with an optional description. */
export function Section({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 border-b border-separator p-5 last:border-b-0 @max-[30rem]/main:p-4">
      <header className="flex max-w-prose flex-col gap-1">
        <h2 id={titleId} className="text-sm font-semibold">
          {title}
        </h2>
        {description ? (
          <div className="text-[0.8125rem] leading-5 text-pretty text-muted">
            {description}
          </div>
        ) : null}
      </header>
      {children}
    </section>
  );
}
