import { useId } from "react";
import type { ReactNode } from "react";

import { Button, Popover } from "@heroui/react";
import { InformationCircleIcon } from "@hugeicons/core-free-icons";
import { useTranslation } from "react-i18next";

import { Icon } from "./icon.tsx";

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

/** A page section with an optional description, and a hint for how to read it. */
export function Section({
  title,
  description,
  hint,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
}) {
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-3 border-b border-separator p-5 last:border-b-0 @max-[30rem]/main:p-4">
      <header className="flex max-w-prose flex-col gap-1">
        <div className="flex items-center gap-1">
          <h2 id={titleId} className="text-sm font-semibold">
            {title}
          </h2>
          {hint ? <SectionHint>{hint}</SectionHint> : null}
        </div>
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
