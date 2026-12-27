import type { ReactNode } from "react";

import type { UseQueryResult } from "@tanstack/react-query";

import { LoadError } from "./load-error.tsx";
import { LoadingState } from "./loading-state.tsx";

/** What a query answered as `children` draw it, or that it loads or failed, so each part of the page stands on its own. */
export function Loaded<Data>({
  query: { data, error, refetch },
  children,
}: {
  query: Pick<UseQueryResult<Data>, "data" | "error" | "refetch">;
  children: (data: Data) => ReactNode;
}) {
  if (error) return <LoadError error={error} onRetry={() => void refetch()} />;

  return data === undefined ? <LoadingState /> : children(data);
}
