import type { ComponentProps } from "react";

import { Button, cn } from "@heroui/react";
import type { UseQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ErrorAlert } from "./error-alert.tsx";

/** A load that failed, offering to try it again; what modules show where `LoadingState` was. */
export function LoadError({
  error,
  onRetry,
}: {
  error: Error;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  return (
    <ErrorAlert
      title={t("common.load-failed")}
      description={error.message}
      onRetry={onRetry}
    />
  );
}

/** A load that failed beside what stays on screen without it, in a line that says why. */
export function LoadErrorLine({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry: () => void;
  className?: string;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="status"
      className={cn("flex items-center gap-2 text-xs", className)}>
      <span className="line-clamp-2 min-w-0 wrap-anywhere" title={message}>
        {message}
      </span>
      <Button size="sm" variant="ghost" className="shrink-0" onPress={onRetry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

/** A section's load that failed, on the sheet its content would fill. */
export function SectionLoadError(props: ComponentProps<typeof LoadError>) {
  return (
    <div className="sheet p-4">
      <LoadError {...props} />
    </div>
  );
}

/** What a load error shows for content that needs every one of `queries`; nothing unless one failed. */
export function loadFailure(
  ...queries: Pick<UseQueryResult, "error" | "refetch">[]
): ComponentProps<typeof LoadError> | undefined {
  const error = queries.find((query) => query.error)?.error;

  return error
    ? {
        error,
        onRetry: () => {
          for (const query of queries) void query.refetch();
        },
      }
    : undefined;
}
