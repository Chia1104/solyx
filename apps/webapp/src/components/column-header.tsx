import type { ReactNode } from "react";

import { cn } from "@heroui/react";

export function ColumnHeader({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <header className="@container/header shrink-0 border-b border-separator">
      <div className={cn("flex min-h-11 items-center gap-3", className)}>
        {children}
      </div>
    </header>
  );
}
