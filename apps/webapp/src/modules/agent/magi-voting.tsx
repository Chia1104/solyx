import { useTranslation } from "react-i18next";

import { MagiUnit } from "@solyx/core/council";

import { useSessionView } from "./agent-session.ts";
import type { HeldVote } from "./agent-turns.ts";
import { OrderVote, ScenarioVotes } from "./magi-panel.tsx";
import { heldMotions, unitReply } from "./magi-vote.ts";

/** What a unit's own session ended with, once it has. */
const useUnitReply = ({ units }: HeldVote, unit: MagiUnit) =>
  useSessionView(
    units.find(({ key }) => key === unit)?.sessionId ?? null,
    unitReply
  );

/** The vote while it is held: each unit deliberates until its ballot is in, as its own session tells. */
export function MagiVoting({ vote }: { vote: HeldVote }) {
  const { t } = useTranslation();

  const replies = {
    [MagiUnit.Melchior]: useUnitReply(vote, MagiUnit.Melchior),
    [MagiUnit.Balthasar]: useUnitReply(vote, MagiUnit.Balthasar),
    [MagiUnit.Casper]: useUnitReply(vote, MagiUnit.Casper),
  };

  if (vote.scenarios) {
    return (
      <ScenarioVotes motions={heldMotions(replies, vote.scenarios, true)} />
    );
  }

  const [motion] = heldMotions(replies, [t("magi.order")], false);

  return <OrderVote motion={motion} />;
}
