import { Button } from "@heroui/react";
import type { ButtonProps } from "@heroui/react";

import { draftMessage } from "./agent-draft.ts";

/** Hands the agent's composer `prompt` in a new conversation, which the user reads and sends. */
export function DraftButton({
  label,
  prompt,
  variant = "secondary",
}: {
  label: string;
  prompt: string;
  variant?: ButtonProps["variant"];
}) {
  return (
    <Button size="sm" variant={variant} onPress={() => draftMessage(prompt)}>
      {label}
    </Button>
  );
}
