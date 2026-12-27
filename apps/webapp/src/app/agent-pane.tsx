import { Tabs, cn } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { ProposalStatus } from "@solyx/core/order-desk";
import { isEnumValue } from "@solyx/utils/is";

import { ColumnHeader } from "../components/column-header.tsx";
import { ViewOptions } from "../components/view-options.tsx";
import { FillList } from "../modules/account/fills-table.tsx";
import { ProfitLoss } from "../modules/account/profit-loss.tsx";
import { WorkingOrderList } from "../modules/account/working-orders.tsx";
import { AgentChat } from "../modules/agent/agent-chat.tsx";
import { agentSessionsQuery } from "../modules/agent/agent-query.ts";
import { AgentSessionControls } from "../modules/agent/agent-sessions.tsx";
import { AgentTab, useAgentStore } from "../modules/agent/agent-store.ts";
import { OrderTicket } from "../modules/proposals/order-ticket.tsx";
import {
  PendingProposals,
  ProposalHistory,
} from "../modules/proposals/proposal-queue.tsx";
import { proposalsQuery } from "../modules/proposals/proposals-query.ts";

const PANEL = "min-h-0 flex-1 overflow-y-auto px-2 pt-0 pb-2";

/** The conversation with the agent and trading, as one row of tabs. */
export function AgentPane({ visible }: { visible: boolean }) {
  const { t } = useTranslation();
  const selected = useAgentStore((state) => state.selected);
  const tab = useAgentStore((state) => state.tab);
  const showTab = useAgentStore((state) => state.showTab);
  const sessions = useQuery(agentSessionsQuery());
  const proposals = useQuery(proposalsQuery());

  // Until the conversations are read, which one is the latest is unknown, not none.
  const latest = sessions.data && (sessions.data[0]?.id ?? null);
  const sessionId = selected === undefined ? latest : selected;

  const awaiting =
    proposals.data?.filter(
      (proposal) => proposal.status === ProposalStatus.AwaitingConfirmation
    ).length ?? 0;

  return (
    <Tabs
      selectedKey={tab}
      onSelectionChange={(key) => {
        if (isEnumValue(AgentTab, key)) showTab(key);
      }}
      className="flex h-full flex-col gap-0">
      {/* The pane's header holds its tabs, and the controls over which conversation while it shows. */}
      <ColumnHeader className="gap-1 px-2">
        <ViewOptions
          tabs
          label={t("agent.title")}
          className="min-w-0 @max-[22rem]/header:compact-options"
          value={tab}
          onChange={showTab}
          options={Object.values(AgentTab).map((id) => {
            const label = t(`agent.tabs.${id}`);

            return {
              id,
              label:
                id === AgentTab.Proposals && awaiting > 0
                  ? `${label} ${awaiting}`
                  : label,
            };
          })}
        />
        {tab === AgentTab.Chat ? (
          <AgentSessionControls sessionId={sessionId ?? null} />
        ) : null}
      </ColumnHeader>
      <Tabs.Panel id={AgentTab.Chat} className="min-h-0 flex-1 px-3 pt-0 pb-3">
        <AgentChat sessionId={sessionId} />
      </Tabs.Panel>
      <Tabs.Panel id={AgentTab.Proposals} className={PANEL}>
        <PendingProposals />
        <WorkingOrderList />
        <FillList />
        <ProposalHistory />
      </Tabs.Panel>
      {/* Kept mounted behind the other tabs, so a draft outlives a look at them. */}
      <Tabs.Panel
        id={AgentTab.Ticket}
        shouldForceMount
        className={cn(PANEL, "data-inert:hidden")}>
        <OrderTicket paneOpen={visible} />
      </Tabs.Panel>
      <Tabs.Panel id={AgentTab.ProfitLoss} className={PANEL}>
        <ProfitLoss />
      </Tabs.Panel>
    </Tabs>
  );
}
