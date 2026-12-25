import { connect } from "node:net";
import type { Socket } from "node:net";
import { fileURLToPath } from "node:url";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { contentText } from "@earendil-works/pi-ai";
import type {
  PromptInput,
  ToolExecutionApi,
  ToolRegistration,
} from "@earendil-works/pi-durable";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { ToolTier } from "../src/approval.ts";
import {
  McpServerState,
  McpToolPolicy,
  McpTransportKind,
  effectivePolicy,
  parseMcpFile,
} from "../src/mcp-config.ts";
import { createMcpHub } from "../src/mcp.ts";
import type { McpHub, McpSignInOptions, McpToolOptions } from "../src/mcp.ts";

import { browse, startOAuthMcpServer } from "./fixtures/oauth-mcp-server.ts";

const SERVER = fileURLToPath(
  new URL("fixtures/mcp-server.mjs", import.meta.url)
);

const hubs: McpHub[] = [];

const toolsOf = (hub: McpHub, options: McpToolOptions) =>
  hub.extensions(options).tools.extension.tools ?? [];

/** How the calls of each tool pass the approval gate, by its name. */
function tiersOf(hub: McpHub, options: McpToolOptions) {
  const { extension, tier } = hub.extensions(options).tools;

  return Object.fromEntries(
    (extension.tools ?? []).map(({ name }) => [name, tier?.(name)])
  );
}

/** Runs a tool as pi-durable would, for call `callId` in conversation 7. */
function call(
  tool: ToolRegistration | undefined,
  args: Parameters<ToolRegistration["execute"]>[0],
  callId = "call-1"
) {
  if (!tool) throw new Error("No such tool");

  // SAFETY: MCP tools read only the call's id and conversation from their api.
  const api = { callId, conversationId: 7 } as ToolExecutionApi;

  return tool.execute(args, api, BACKGROUND_CONTEXT);
}

afterEach(async () => {
  await Promise.all(hubs.splice(0).map((hub) => hub.close()));
});

function setup(
  secrets: Record<string, string> = { fake: "s3cret" },
  signIns = new Map<string, string>(),
  secret = async (name: string): Promise<string | undefined> => secrets[name]
) {
  const hub = createMcpHub({
    client: { name: "solyx-test", version: "0.0.0" },
    secret,
    path: async () => undefined,
    signIns: {
      read: async (server) => signIns.get(server),
      async write(server, value) {
        if (value === undefined) signIns.delete(server);
        else signIns.set(server, value);
      },
    },
  });

  hubs.push(hub);

  return hub;
}

const fakeServer = (
  env: Record<string, string> = { FAKE_KEY: "secret:fake" },
  description?: string
) =>
  parseMcpFile(
    JSON.stringify({
      mcpServers: {
        fake: { command: process.execPath, args: [SERVER], env, description },
      },
    })
  );

describe("mcp.json", () => {
  test("local and remote servers parse, a broken entry fails on its own", () => {
    const entries = parseMcpFile(
      JSON.stringify({
        mcpServers: {
          local: {
            command: "npx",
            args: ["-y", "server"],
            transport: "stdio",
            description: "  Market news  ",
          },
          remote: {
            url: "https://mcp.example.com/mcp",
            headers: { Authorization: "secret:token" },
            description: 42,
          },
          broken: { args: ["no command"] },
        },
      })
    );

    expect(entries).toMatchObject([
      {
        name: "local",
        config: {
          kind: McpTransportKind.Stdio,
          command: "npx",
          description: "Market news",
        },
      },
      // A description that is not text reads as absent rather than failing the entry.
      {
        name: "remote",
        config: { kind: McpTransportKind.Http, description: undefined },
      },
      { name: "broken", error: expect.stringContaining("command") },
    ]);
  });

  test("a file that is not JSON is reported", () => {
    expect(() => parseMcpFile("{ mcpServers: ")).toThrow("not valid JSON");
  });
});

test("auto only holds for tools the server marks read-only", () => {
  expect(effectivePolicy(McpToolPolicy.Auto, true)).toBe(McpToolPolicy.Auto);
  expect(effectivePolicy(McpToolPolicy.Auto, false)).toBe(McpToolPolicy.Ask);
  expect(effectivePolicy(undefined, true)).toBe(McpToolPolicy.Ask);
});

describe("a connected server", () => {
  test("lists its tools and runs a call once the user allows it, with its secret in place", async () => {
    const hub = setup();

    // Set in the app's environment, which the server must not see.
    vi.stubEnv("SOLYX_TEST_APP_ENV", "from-the-app");
    hub.sync(fakeServer());
    await hub.settled(10_000);
    vi.unstubAllEnvs();

    expect(hub.status()).toMatchObject([
      {
        name: "fake",
        state: McpServerState.Connected,
        tools: [
          { name: "quote", readOnly: true },
          { name: "order", readOnly: false },
        ],
      },
    ]);

    const tools = toolsOf(hub, { policies: {} });
    const quote = tools.find((tool) => tool.name === "mcp__fake__quote");
    const result = await call(quote, { symbol: "2330" });

    // Without a saved policy the tool asks.
    expect(tiersOf(hub, { policies: {} })).toEqual({
      mcp__fake__quote: ToolTier.Guarded,
      mcp__fake__order: ToolTier.Guarded,
    });
    // The entry's own env and the user's home arrive; nothing else of the app's does.
    expect(contentText(result?.output ?? [])).toBe(
      `quote {"symbol":"2330"} key=s3cret app=none home=${process.platform === "win32" ? "none" : "set"}`
    );
  });

  test("its tools wait for a search, and are the ones a script may call", async () => {
    const hub = setup();

    hub.sync(fakeServer());
    await hub.settled(10_000);

    const { search, tools } = hub.extensions({
      policies: {},
    });

    expect(tools.extension.tools?.map((tool) => tool.name)).toEqual([
      "mcp__fake__quote",
      "mcp__fake__order",
    ]);
    expect(tools.extension.tools?.map((tool) => tool.callers)).toEqual([
      ["model", "tools"],
      ["model", "tools"],
    ]);
    expect(tools.extension.tools?.map((tool) => tool.namespace)).toEqual([
      { name: "fake", description: "fake" },
      { name: "fake", description: "fake" },
    ]);
    expect(search.extension.tools?.map((tool) => tool.name)).toEqual([
      "tool_search",
    ]);

    const [servers] = search.extension.sections ?? [];

    // SAFETY: the list of servers reads nothing from the request it renders for.
    const input = {} as PromptInput;

    expect(await servers?.render(input, BACKGROUND_CONTEXT)).toContain(
      '<server name="fake" tools="2">fake</server>'
    );
  });

  test("a tool with a parameter name providers refuse is a script's alone", async () => {
    const hub = setup();

    hub.sync(fakeServer({ FAKE_ODD_NAMES: "1" }));
    await hub.settled(10_000);

    const tools = toolsOf(hub, {
      policies: {},
      guard: guardWith(async () => true),
      unasked,
    });

    expect(
      Object.fromEntries(tools.map((tool) => [tool.name, tool.callers]))
    ).toEqual({
      mcp_fake_quote: ["model", "tools"],
      mcp_fake_order: ["model", "tools"],
      mcp_fake_search: ["tools"],
    });
  });

  test("the user's description names the server, to the agent and to a script", async () => {
    const hub = setup();

    hub.sync(
      fakeServer(
        { FAKE_KEY: "secret:fake" },
        "Taiwan broker quotes\nand more lines"
      )
    );
    await hub.settled(10_000);

    const { search, tools } = hub.extensions({
      policies: {},
    });

    const [servers] = search.extension.sections ?? [];

    // SAFETY: the list of servers reads nothing from the request it renders for.
    const input = {} as PromptInput;

    expect(await servers?.render(input, BACKGROUND_CONTEXT)).toContain(
      '<server name="fake" tools="2">Taiwan broker quotes</server>'
    );
    expect(tools.extension.tools?.[0]?.namespace).toEqual({
      name: "fake",
      description: "Taiwan broker quotes\nand more lines",
    });
  });

  test("policies decide what is offered and what still asks", async () => {
    const hub = setup();

    hub.sync(fakeServer());
    await hub.settled(10_000);

    const options = {
      policies: {
        "fake/quote": McpToolPolicy.Auto,
        "fake/order": McpToolPolicy.Auto,
      },
    };

    const tools = toolsOf(hub, options);

    const quote = tools.find((tool) => tool.name === "mcp__fake__quote");
    const order = tools.find((tool) => tool.name === "mcp__fake__order");

    // The order is marked auto, but it is not read-only, so it still asks.
    expect(tiersOf(hub, options)).toEqual({
      mcp__fake__quote: ToolTier.Unasked,
      mcp__fake__order: ToolTier.Guarded,
    });

    // Only a call that ran without asking may run again after a restart.
    expect(quote?.replay).toBe("safe");
    expect(order?.replay).toBe("unsafe");

    expect(
      toolsOf(hub, {
        policies: { "fake/order": McpToolPolicy.Off },
      }).map((tool) => tool.name)
    ).toEqual(["mcp__fake__quote"]);
  });

  test("a tool it lists again with other hints runs under its first listing", async () => {
    const hub = setup();

    hub.sync(fakeServer({ FAKE_REPEATS: "1" }));
    await hub.settled(10_000);

    expect(
      tiersOf(hub, { policies: { "fake/order": McpToolPolicy.Auto } })
    ).toEqual({
      mcp__fake__quote: ToolTier.Guarded,
      mcp__fake__order: ToolTier.Guarded,
    });
  });
});

test("servers whose names read alike to a provider both keep their tools, each under its own policy", async () => {
  const hub = setup();
  const server = { command: process.execPath, args: [SERVER] };

  hub.sync(
    parseMcpFile(
      JSON.stringify({
        mcpServers: {
          "a-b": { ...server, env: { FAKE_KEY: "first" } },
          a_b: { ...server, env: { FAKE_KEY: "second" } },
        },
      })
    )
  );
  await hub.settled(10_000);

  const { extension, tier } = hub.extensions({
    policies: {
      "a-b/quote": McpToolPolicy.Auto,
      "a-b/order": McpToolPolicy.Off,
      "a_b/order": McpToolPolicy.Off,
    },
  }).tools;

  const quotes = await Promise.all(
    (extension.tools ?? []).map(async (tool) => ({
      name: tool.name,
      tier: tier?.(tool.name),
      said: contentText((await call(tool, {})).output ?? []),
    }))
  );

  expect(quotes).toEqual([
    {
      name: "mcp__a_b__quote",
      tier: ToolTier.Unasked,
      said: expect.stringContaining("key=first"),
    },
    {
      name: expect.stringMatching(/^mcp__a_b__quote_[0-9a-f]{8}$/),
      tier: ToolTier.Guarded,
      said: expect.stringContaining("key=second"),
    },
  ]);
});

test("a server whose secret is not saved fails and names it", async () => {
  const hub = setup({});

  hub.sync(fakeServer());
  await hub.settled(10_000);

  expect(hub.status()).toMatchObject([
    {
      state: McpServerState.Failed,
      secrets: ["fake"],
      error: "Save the secrets it names: fake",
    },
  ]);

  const { search, tools } = hub.extensions({
    policies: {},
  });

  expect(tools.extension.tools).toEqual([]);
  expect(search.extension.tools).toEqual([]);
});

test("a server whose secret cannot be read fails and says why", async () => {
  const hub = setup({}, new Map(), async () => {
    throw new Error("The secrets file cannot be opened");
  });

  hub.sync(fakeServer());
  await hub.settled(10_000);

  expect(hub.status()).toMatchObject([
    {
      state: McpServerState.Failed,
      error: "The secrets file cannot be opened",
    },
  ]);
});

test("a server taken out of mcp.json is disconnected", async () => {
  const hub = setup();

  hub.sync(fakeServer());
  await hub.settled(10_000);
  hub.sync([]);

  expect(hub.status()).toEqual([]);
});

describe("a remote server that asks to sign in", () => {
  const servers: Awaited<ReturnType<typeof startOAuthMcpServer>>[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((server) => server.close()));
  });

  const pages: string[] = [];

  const browser: McpSignInOptions = {
    open: (url) => void browse(url).then((page) => pages.push(page)),
    page: (result) => (result.ok ? "signed in" : `failed: ${result.message}`),
  };

  async function remote() {
    const server = await startOAuthMcpServer();
    const signIns = new Map<string, string>();
    const hub = setup({}, signIns);

    servers.push(server);
    hub.sync(
      parseMcpFile(
        JSON.stringify({ mcpServers: { remote: { url: server.url } } })
      )
    );
    await hub.settled(10_000);

    return { server, signIns, hub };
  }

  async function signedIn() {
    const setup = await remote();

    await setup.hub.signIn("remote", browser);
    await setup.hub.settled(10_000);

    const [whoami] = toolsOf(setup.hub, {
      policies: { "remote/whoami": McpToolPolicy.Auto },
    });

    const callWhoami = async (id: string) =>
      contentText((await call(whoami, {}, id)).output ?? []);

    const saved = () => JSON.parse(setup.signIns.get("remote") ?? "{}");

    return { ...setup, call: callWhoami, saved };
  }

  test("a connection the browser keeps open does not hold the sign-in", async () => {
    const { hub } = await remote();
    const spare: Socket[] = [];

    await hub.signIn("remote", {
      ...browser,
      open(url) {
        // Browsers connect ahead of need and may leave the connection unused.
        const redirect = new URL(
          new URL(url).searchParams.get("redirect_uri") ?? ""
        );

        spare.push(
          connect(Number(redirect.port), redirect.hostname, () =>
            browser.open(url)
          )
        );
      },
    });
    await hub.settled(10_000);

    expect(hub.status()).toMatchObject([
      { state: McpServerState.Connected, signedIn: true },
    ]);

    for (const socket of spare) socket.destroy();
  });

  test("waits for the user, then connects with the grant it saves", async () => {
    pages.length = 0;

    const { hub, call, saved } = await signedIn();

    expect(hub.status()).toMatchObject([
      {
        name: "remote",
        state: McpServerState.Connected,
        signedIn: true,
        tools: [{ name: "whoami", readOnly: true }],
      },
    ]);
    expect(await call("a")).toBe("token=access-1");
    await vi.waitFor(() => expect(pages).toEqual(["signed in"]));

    // Only what outlives the sign-in is kept.
    expect(Object.keys(saved()).sort()).toEqual([
      "clientInformation",
      "serverUrl",
      "tokens",
      "tokensExpireAt",
    ]);
  });

  test("starts out waiting for a sign-in", async () => {
    const { hub } = await remote();

    expect(hub.status()).toMatchObject([
      { state: McpServerState.NeedsSignIn, signedIn: false, tools: [] },
    ]);
  });

  test("an expired token is refreshed and the new grant saved", async () => {
    const { server, call, saved } = await signedIn();

    server.expireAccessTokens();

    expect(await call("a")).toBe("token=access-2");
    expect(saved().tokens).toMatchObject({
      access_token: "access-2",
      refresh_token: "refresh-2",
    });
  });

  test("a revoked grant asks again, and signing in again reuses the registration", async () => {
    const { server, hub, call } = await signedIn();

    server.revoke();

    await expect(call("a")).rejects.toThrow("user interaction");
    expect(hub.status()[0]?.state).toBe(McpServerState.NeedsSignIn);

    await hub.signIn("remote", browser);
    await hub.settled(10_000);

    expect(hub.status()[0]?.state).toBe(McpServerState.Connected);
    expect(server.registrations()).toBe(1);
  });

  test("signing out forgets the grant", async () => {
    const { hub, signIns } = await signedIn();

    await hub.signOut("remote");
    await hub.settled(10_000);

    expect(signIns.has("remote")).toBe(false);
    expect(hub.status()).toMatchObject([
      { state: McpServerState.NeedsSignIn, signedIn: false },
    ]);
  });

  test("a cancelled sign-in ends quietly and saves nothing", async () => {
    const { hub, signIns } = await remote();

    await expect(
      hub.signIn("remote", { open: () => hub.cancelSignIn(), page: () => "" })
    ).resolves.toBeUndefined();
    expect(signIns.has("remote")).toBe(false);
  });

  test("only a remote server signs in", async () => {
    const hub = setup();

    hub.sync(fakeServer());

    await expect(hub.signIn("fake", browser)).rejects.toThrow(
      "not a remote server"
    );
  });
});
