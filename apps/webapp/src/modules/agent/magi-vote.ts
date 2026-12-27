import { isBusy } from "@chia1104/motoko-wire";
import type { MotokoSessionView } from "@chia1104/motoko-wire";

import {
  MagiUnit,
  ballotSchema,
  councilOutcome,
  resolveCouncil,
  scenarioBallotSchema,
} from "@solyx/core/council";
import type { Council, CouncilOutcome, UnitVote } from "@solyx/core/council";

/** The tool Motoko has a sub-agent give its answer by. */
const ANSWER = "answer";

export type CastVote = Pick<UnitVote, "unit" | "vote" | "reason">;

/** What was put to the units, and how they voted on it. */
export interface Motion {
  subject: string;
  /** The votes that are in; a unit still deliberating has none. */
  votes: readonly CastVote[];
  /** How it came out; `undefined` while a unit still deliberates. */
  outcome: CouncilOutcome | undefined;
}

/** A motion whose vote is over. */
export const votedMotion = (subject: string, council: Council): Motion => ({
  subject,
  votes: council.votes,
  outcome: councilOutcome(council),
});

/**
 * What ended a unit's session: its ballot, or the notice of a run that ended without one. Each is a
 * part of the view, so it stays the same while the view adds nothing to it.
 */
export function unitReply(view: MotokoSessionView) {
  const ballot = view.items.findLast(
    (item) =>
      item.kind === "tool" && item.toolName === ANSWER && item.status === "ok"
  );

  if (ballot || isBusy(view)) return ballot;

  return view.items.findLast((item) => item.kind === "notice");
}

export type UnitReply = ReturnType<typeof unitReply>;

/** How a unit voted on each motion, or `undefined` while it deliberates. */
function castVotes(
  unit: MagiUnit,
  reply: UnitReply,
  scenarios: number | undefined
): CastVote[] | undefined {
  if (!reply) return undefined;

  const count = scenarios ?? 1;

  if (reply.kind !== "tool") {
    const reason = reply.kind === "notice" ? (reply.error ?? "") : "";

    return Array.from({ length: count }, () => ({ unit, vote: null, reason }));
  }

  if (scenarios === undefined) {
    const ballot = ballotSchema.safeParse(reply.args).data;

    return ballot && [{ unit, ...ballot }];
  }

  const ballot = scenarioBallotSchema.safeParse(reply.args).data;

  return (
    ballot &&
    Array.from({ length: count }, (_, index) => {
      const cast = ballot.votes.find(({ motion }) => motion === index + 1);

      return { unit, vote: cast?.vote ?? null, reason: cast?.reason ?? "" };
    })
  );
}

/** The motions as they stand while the vote is held, from what each unit has replied so far. */
export function heldMotions(
  replies: Record<MagiUnit, UnitReply>,
  subjects: readonly string[],
  scenarios: boolean
): Motion[] {
  const units = Object.values(MagiUnit);

  const cast = units.flatMap((unit) => {
    const votes = castVotes(
      unit,
      replies[unit],
      scenarios ? subjects.length : undefined
    );

    return votes ? [votes] : [];
  });

  return subjects.map((subject, index) => {
    const votes = cast.map((each) => each[index]);

    return {
      subject,
      votes,
      outcome:
        votes.length === units.length
          ? councilOutcome(resolveCouncil(votes))
          : undefined,
    };
  });
}
