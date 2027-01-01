import { randomUUID } from "node:crypto";
import { once } from "node:events";

import type { ToolResult } from "@chia1104/motoko-core";
import { serve } from "@hono/node-server";
import type { ServerType } from "@hono/node-server";
import {
  McpServer,
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
} from "@modelcontextprotocol/server";
import type { CallToolRequest, Tool } from "@modelcontextprotocol/server";
import * as z from "zod";

/** The name the app's tools are served under, which an agent puts before each tool's own. */
export const TOOL_SERVER_NAME = "solyx";

const HOST = "127.0.0.1";

export interface ServedCall {
  /** As the agent sent it: its tool, arguments nothing has checked, and what it says of itself. */
  params: CallToolRequest["params"];
  /** Aborts once the agent no longer waits for the answer. */
  signal: AbortSignal;
}

/** The tools one conversation's agent is served. */
export interface ServedTools {
  tools: readonly Pick<Tool, "name" | "description" | "inputSchema">[];
  /** Runs a call; a rejection is the call's error, which the model reads. */
  call(call: ServedCall): Promise<ToolResult>;
}

export interface ToolServing {
  url: string;
  /** What every request carries as its bearer token, which only this conversation's agent is told. */
  token: string;
  /** Serves the conversation no more, and closes the listener once it was the last. */
  close(): void;
}

const addressSchema = z.object({ port: z.number() });

const mcpServer = ({ tools, call }: ServedTools) => {
  const server = new McpServer(
    { name: TOOL_SERVER_NAME, version: "1" },
    { capabilities: { tools: {} } }
  );

  // The tools' schemas are JSON Schema already, which only the server underneath takes as it is.
  const { server: requests } = server;

  requests.setRequestHandler("tools/list", () => ({ tools: [...tools] }));
  requests.setRequestHandler("tools/call", async ({ params }, { mcpReq }) => {
    const { text, images, isError } = await call({
      params,
      signal: mcpReq.signal,
    });

    return {
      content: [
        { type: "text" as const, text },
        ...(images ?? []).map(({ data, mimeType }) => ({
          type: "image" as const,
          data,
          mimeType,
        })),
      ],
      ...(isError && { isError }),
    };
  });

  return server;
};

/**
 * Serves the app's tools to external agents over MCP on this computer's own address, on any free
 * port. The listener is open only while a conversation's agent runs, and answers only a request that
 * carries the token of one, with that conversation's tools.
 */
export function createToolServer() {
  const served = new Map<string, ReturnType<typeof createMcpHandler>>();
  let listener: Promise<ServerType> | undefined;

  async function answer(request: Request): Promise<Response> {
    const stray = hostHeaderValidationResponse(
      request,
      localhostAllowedHostnames()
    );

    if (stray) return stray;

    const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/);
    const handler = token && served.get(token[1]);

    return handler
      ? handler.fetch(request)
      : new Response(null, { status: 401 });
  }

  async function listen() {
    const server = serve({ fetch: answer, hostname: HOST, port: 0 });

    if (!server.listening) await once(server, "listening");

    return server;
  }

  /** Closes the listener where nothing is served; one that never opened has nothing to close. */
  function closeUnused() {
    if (served.size > 0) return;

    void listener?.then(
      (server) => server.close(),
      () => undefined
    );
    listener = undefined;
  }

  return {
    async open(tools: ServedTools): Promise<ToolServing> {
      const token = randomUUID();

      const handler = createMcpHandler(() => mcpServer(tools), {
        // Headers go out at once, so a call that waits minutes does not run into a client's timeout.
        responseMode: "sse",
      });

      served.set(token, handler);

      const close = () => {
        if (!served.delete(token)) return;

        void handler.close();
        closeUnused();
      };

      try {
        listener ??= listen();

        const { port } = addressSchema.parse((await listener).address());

        return { url: `http://${HOST}:${port}/mcp`, token, close };
      } catch (error) {
        listener = undefined;
        close();

        throw error;
      }
    },
  };
}
