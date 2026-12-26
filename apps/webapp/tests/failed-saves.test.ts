import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type * as TanstackQueryUtils from "@orpc/tanstack-query";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type * as TanstackQuery from "@tanstack/react-query";
import { expect, test, vi } from "vite-plus/test";

import {
  McpServerState,
  McpToolPolicy,
  McpTransportKind,
} from "@solyx/agent/mcp-config";

import { orpc } from "../src/app/rpc.ts";
import { CodeExecutionSettings } from "../src/modules/settings/code-execution-settings.tsx";
import { McpServer } from "../src/modules/settings/mcp-server.tsx";

// Every save has failed, as each does while the config file does not parse.
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof TanstackQuery>()),
  useMutation: () => ({
    isPending: false,
    error: new Error("config.json does not parse"),
  }),
}));

// The module writes the page's language as it loads.
vi.mock("../src/app/i18n.ts", () => ({ currentLocale: vi.fn() }));

// The module opens the window's port to the backend as it loads.
vi.mock("../src/app/rpc.ts", async () => {
  const { createTanstackQueryUtils } = await vi.importActual<
    typeof TanstackQueryUtils
  >("@orpc/tanstack-query");

  const call = vi.fn();

  return {
    client: {},
    orpc: createTanstackQueryUtils({
      settings: {
        codeExecution: call,
        setAgentShell: call,
        setAgentShellSandbox: call,
      },
    }),
  };
});

/** How many times what `ui` shows says that a setting was not saved. */
function unsaved(ui: ReactNode) {
  const queryClient = new QueryClient();

  queryClient.setQueryData(orpc.settings.codeExecution.queryKey(), {
    shell: true,
    sandbox: { supported: true, enabled: false, problems: [] },
  });

  const shown = renderToStaticMarkup(
    createElement(QueryClientProvider, { client: queryClient }, ui)
  );

  return shown.split("settings.save-failed").length - 1;
}

test("the shell and the sandbox each say when their switch was not saved", () => {
  expect(unsaved(createElement(CodeExecutionSettings))).toBe(2);
});

test("an MCP server's tools say when what they may do was not saved", () => {
  const tools = Array.from({ length: 8 }, (_, index) => ({
    name: `tool_${index}`,
    readOnly: true,
    policy: McpToolPolicy.Auto,
  }));

  const server = {
    name: "notes",
    kind: McpTransportKind.Http,
    target: "https://example.com/mcp",
    state: McpServerState.Connected,
    tools,
    secrets: [],
    signedIn: false,
  };

  // Each tool's own, and the one that sets them all.
  expect(unsaved(createElement(McpServer, { server }))).toBe(tools.length + 1);
});
