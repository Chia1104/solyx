import type { NavigateFn } from "@tanstack/react-router";

import { DestinationKind } from "@solyx/api/workspace";
import type { Destination } from "@solyx/api/workspace";

import { Pane } from "../../app/layout-store.ts";
import { showPane } from "../../app/pane-peek.ts";
import { client, forEachEvent } from "../../app/rpc.ts";
import { showConversation } from "../agent/agent-draft.ts";
import { AgentTab, useAgentStore } from "../agent/agent-store.ts";

/**
 * Shows a place in the workspace, as one the backend asks for. It is handed `navigate` rather
 * than importing the router, whose routes import the pages that show places.
 */
export function showDestination(
  destination: Destination,
  navigate: NavigateFn
) {
  switch (destination.kind) {
    case DestinationKind.Proposals:
      showPane(Pane.Agent);
      useAgentStore.getState().showTab(AgentTab.Proposals);
      break;
    case DestinationKind.Conversation:
      showConversation(destination.sessionId);
      break;
    case DestinationKind.Tasks:
      void navigate({ to: "/tasks" });
      break;
    case DestinationKind.Settings:
      void navigate({
        to: "/settings",
        search: { section: destination.section },
      });
  }
}

/** Shows each place the backend asks for, such as the one a row of the tray's menu names. */
export function followDestinations(navigate: NavigateFn) {
  const take = async () => {
    const destination = await client.workspace.takeDestination();

    if (destination) showDestination(destination, navigate);
  };

  void forEachEvent(client.workspace.changes(), () => void take());

  // One asked for while this window was still loading waits to be taken.
  void take();
}
