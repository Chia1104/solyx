import type { ReactNode } from "react";

import { cn } from "@heroui/react";

import { ColumnHeader } from "./column-header.tsx";

/** Keeps reading content at a comfortable width in the middle of the main view. */
export function PageColumn({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-[var(--page-width,48rem)] flex-col">
      {children}
    </div>
  );
}

/** A titled page: the title in the main view's header and the sections under it. */
export function Page({
  title,
  header,
  controls,
  children,
}: {
  title: string;
  /** What the title's row holds beside it, such as the page's tabs. */
  header?: ReactNode;
  /** What the title's row holds at its end, such as a filter over the whole page. */
  controls?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      className={cn("flex h-full flex-col", header && "[--page-width:64rem]")}>
      <ColumnHeader className="mx-auto w-full max-w-[var(--page-width,48rem)] px-5 @max-[30rem]/header:gap-2 @max-[30rem]/header:px-4">
        <h1 className="truncate text-sm font-semibold">{title}</h1>
        {header}
        {controls ? <div className="ml-auto shrink-0">{controls}</div> : null}
      </ColumnHeader>
      <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
        <PageColumn>{children}</PageColumn>
      </div>
    </div>
  );
}
