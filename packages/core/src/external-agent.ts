import { isEnumValue } from "@solyx/utils/is";

/**
 * An agent of its own that the user installed and signed in to, which runs a conversation in the
 * app agent's place. Its id stands where a provider's does, so a pick of one of its models names it.
 */
export const ExternalAgent = {
  ClaudeCode: "claude-code",
} as const;

export type ExternalAgent = (typeof ExternalAgent)[keyof typeof ExternalAgent];

/** The external agent a picked model runs on; `undefined` where the app's own agent does. */
export const pickedAgent = (
  model: { provider: string } | null
): ExternalAgent | undefined =>
  model && isEnumValue(ExternalAgent, model.provider)
    ? model.provider
    : undefined;

const SESSION_PREFIX = "external-";

export const newExternalSessionId = () =>
  `${SESSION_PREFIX}${crypto.randomUUID()}`;

/** Whether an external agent runs the conversation, which its id tells for its whole life. */
export const isExternalSession = (id: string) => id.startsWith(SESSION_PREFIX);
