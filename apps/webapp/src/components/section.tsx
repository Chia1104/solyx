import { useId } from "react";
import type { ReactNode } from "react";

import { Button, Popover } from "@heroui/react";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { isString } from "es-toolkit";
import { useTranslation } from "react-i18next";

import { Icon } from "./icon.tsx";
import { useSought } from "./sought.ts";

/** How to read a section, behind a mark beside its title, for what a description would say at length. */
function SectionHint({ children }: { children: ReactNode }) {
  const { t } = useTranslation();

  return (
    <Popover>
      <Button
        isIconOnly
        size="sm"
        variant="ghost"
        aria-label={t("section-hint")}
        className="-my-1.5 size-6 min-w-0 text-muted">
        <Icon icon={InformationCircleIcon} className="size-3.5" />
      </Button>
      <Popover.Content placement="bottom start" className="max-w-80">
        <Popover.Dialog className="text-xs leading-5 text-pretty">
          {children}
        </Popover.Dialog>
      </Popover.Content>
    </Popover>
  );
}

function SectionTitle({
  id,
  count,
  hint,
  children,
}: {
  id: string;
  count: number | undefined;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1">
      <h2 id={id} className="text-sm font-semibold">
        {children}
        {count ? (
          <span className="ml-1.5 font-normal text-muted tabular-nums">
            {count}
          </span>
        ) : null}
      </h2>
      {hint ? <SectionHint>{hint}</SectionHint> : null}
    </div>
  );
}

/**
 * A page section with an optional description, and a hint for how to read it. Without a `title`,
 * as where the page's own says it, it needs an `aria-label`.
 */
export function Section({
  title,
  count,
  description,
  hint,
  action,
  "aria-label": ariaLabel,
  children,
}: {
  title?: ReactNode;
  /** How many things it holds. */
  count?: number;
  description?: ReactNode;
  hint?: ReactNode;
  /** What the title's row ends with, such as the way to more of the same. */
  action?: ReactNode;
  "aria-label"?: string;
  children: ReactNode;
}) {
  const titleId = useId();

  const section = useSought<HTMLElement>(isString(title) ? title : undefined);

  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={ariaLabel}
      aria-labelledby={title ? titleId : undefined}
      className="flex flex-col gap-3 border-b border-separator p-5 outline-none last:border-b-0 @max-[30rem]/main:p-4">
      {title || description ? (
        <header className="flex items-start gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {title ? (
              <SectionTitle id={titleId} count={count} hint={hint}>
                {title}
              </SectionTitle>
            ) : null}
            {description ? (
              // The measure is of the page's text, which this is smaller than.
              <div className="max-w-prose">
                <div className="text-[0.8125rem] leading-5 text-pretty text-muted">
                  {description}
                </div>
              </div>
            ) : null}
          </div>
          {action ? <div className="flex shrink-0 gap-2">{action}</div> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
