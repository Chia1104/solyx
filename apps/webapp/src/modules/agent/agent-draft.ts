import { Pane } from "../../app/layout-store.ts";
import { showPane } from "../../app/pane-peek.ts";

import { AgentTab, useAgentStore } from "./agent-store.ts";

/** Shows a conversation, or a new one for `null`, on the agent pane's Chat tab. */
export function showConversation(id: string | null) {
  const { select, showTab } = useAgentStore.getState();

  showPane(Pane.Agent);
  showTab(AgentTab.Chat);
  select(id);
}

/** Hands the agent's composer a message to send in a new conversation, which it shows; the user sends it. */
export function draftMessage(text: string) {
  showConversation(null);
  useAgentStore.getState().setDraft(text);
}
