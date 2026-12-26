import { unlessAhead } from "./date.ts";

/** An answer as it was kept, with when it was asked for. */
export interface KeptAnswer<Answer> {
  askedAt: number;
  answer: Answer;
}

/** Where one scope's answers are kept, each under its key. */
export interface AnswerStore<Answer> {
  read(key: string): KeptAnswer<Answer> | undefined;
  write(key: string, kept: KeptAnswer<Answer>): void;
}

/** Hands out each scope's store; a scope is a name one reader keeps one kind of answer under. */
export type AnswerStores = <Answer>(scope: string) => AnswerStore<Answer>;

/** Whether an answer asked for at `askedAt` still serves at `now`. */
export type Freshness<Key> = (
  key: Key,
  askedAt: number,
  now: number
) => boolean;

/** Fresh for `ms` after it was asked for. */
export const freshFor =
  (ms: number): Freshness<unknown> =>
  (_key, askedAt, now) =>
    now - askedAt < ms;

export interface KeepFreshOptions<Key, Answer> {
  store: AnswerStore<Answer>;
  /** The key an answer is kept under, one per answer. */
  id: (key: Key) => string;
  ask: (key: Key) => Promise<Answer>;
  fresh: Freshness<Key>;
  /**
   * Serves the answer last kept, however old, when an ask fails, so a source that fails for a
   * while leaves its last answer; a key never answered still fails.
   * @default false
   */
  keepOnFailure?: boolean;
  now: () => Date;
}

/**
 * Serves each key's answer from the store while it is fresh, and otherwise asks and keeps what
 * comes back: a failure keeps nothing, so the next read asks again, and readers that come while
 * an ask is under way share it rather than asking too.
 */
export function keepFresh<Key, Answer>({
  store,
  id,
  ask,
  fresh,
  keepOnFailure = false,
  now,
}: KeepFreshOptions<Key, Answer>): (key: Key) => Promise<Answer> {
  const asking = new Map<string, Promise<Answer>>();

  return (key) => {
    const under = id(key);
    const shared = asking.get(under);

    if (shared) return shared;

    const at = now().getTime();
    const held = store.read(under);

    if (
      held &&
      unlessAhead(held.askedAt, at) !== null &&
      fresh(key, held.askedAt, at)
    ) {
      return Promise.resolve(held.answer);
    }

    const answer = ask(key)
      .then((answer) => {
        store.write(under, { askedAt: at, answer });

        return answer;
      })
      .catch((error) => {
        if (keepOnFailure && held) return held.answer;

        throw error;
      })
      .finally(() => asking.delete(under));

    asking.set(under, answer);

    return answer;
  };
}

/** Answers kept in memory alone. */
export function memoryAnswers(): AnswerStores {
  const scopes = new Map<string, Map<string, KeptAnswer<unknown>>>();

  return <Answer>(scope: string): AnswerStore<Answer> => {
    const kept = scopes.get(scope) ?? new Map<string, KeptAnswer<unknown>>();

    scopes.set(scope, kept);

    return {
      // SAFETY: a scope's answers are written by `write` below with the `Answer` its one reader keeps.
      read: (key) => kept.get(key) as KeptAnswer<Answer> | undefined,
      write(key, answer) {
        kept.set(key, answer);
      },
    };
  };
}
