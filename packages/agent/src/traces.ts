import { modelCallId } from "@chia1104/motoko-core";
import type { ToolDefinition } from "@chia1104/motoko-core";
import type { AppExtension } from "@chia1104/motoko-pi";
import type { MotokoEvent, RunEndReason } from "@chia1104/motoko-wire";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  GenerationTask,
  ToolTask,
  defineExtension,
  hook,
} from "@earendil-works/pi-durable";
import type { Extension, HookApi } from "@earendil-works/pi-durable";
import { ROOT_CONTEXT, SpanStatusCode, trace } from "@opentelemetry/api";
import type { Attributes, Span, Tracer } from "@opentelemetry/api";

// OpenTelemetry's GenAI conventions are incubating, so their names are copied rather than imported.
const ATTR_GEN_AI_OPERATION_NAME = "gen_ai.operation.name";

const ATTR_GEN_AI_AGENT_NAME = "gen_ai.agent.name";

const ATTR_GEN_AI_CONVERSATION_ID = "gen_ai.conversation.id";

const ATTR_GEN_AI_PROVIDER_NAME = "gen_ai.provider.name";

const ATTR_GEN_AI_REQUEST_MODEL = "gen_ai.request.model";

const ATTR_GEN_AI_RESPONSE_MODEL = "gen_ai.response.model";

const ATTR_GEN_AI_RESPONSE_FINISH_REASONS = "gen_ai.response.finish_reasons";

const ATTR_GEN_AI_USAGE_INPUT_TOKENS = "gen_ai.usage.input_tokens";

const ATTR_GEN_AI_USAGE_OUTPUT_TOKENS = "gen_ai.usage.output_tokens";

const ATTR_GEN_AI_USAGE_CACHE_READ_INPUT_TOKENS =
  "gen_ai.usage.cache_read.input_tokens";

const ATTR_GEN_AI_USAGE_CACHE_CREATION_INPUT_TOKENS =
  "gen_ai.usage.cache_creation.input_tokens";

const ATTR_GEN_AI_TOOL_NAME = "gen_ai.tool.name";

const ATTR_GEN_AI_TOOL_CALL_ID = "gen_ai.tool.call.id";

const ATTR_ERROR_TYPE = "error.type";

/** What pi-ai prices a reply at, in US dollars. */
const ATTR_SOLYX_USAGE_COST = "solyx.usage.cost";

const AGENT_NAME = "Solyx";

/** A run under way: its span, and the requests and tool calls still open under it. */
interface Run {
  span: Span;
  /** By the generation task that asks. */
  requests: Map<string, Span>;
  /** By tool call. */
  tools: Map<string, Span>;
  /** By tool call, those that ended among them, which what a call handed out goes under. */
  calls: Map<string, Span>;
  /** The sub-agents its calls handed work to, by session, each with the span of its call. */
  delegated: Map<string, { agent: string; parent: Span }>;
}

/** A request a sub-agent made, and what came back once it did. */
interface DelegatedRequest {
  taskId: string;
  /** Epoch milliseconds. */
  start: number;
  reply?: { message: AssistantMessage; at: number };
}

function fail(span: Span, type: string) {
  span.setAttribute(ATTR_ERROR_TYPE, type);
  span.setStatus({ code: SpanStatusCode.ERROR });
}

const failed = ({ stopReason }: AssistantMessage) =>
  stopReason === "error" || stopReason === "aborted";

function replyAttributes({
  provider,
  model,
  responseModel,
  stopReason,
  usage,
}: AssistantMessage): Attributes {
  return {
    [ATTR_GEN_AI_PROVIDER_NAME]: provider,
    [ATTR_GEN_AI_REQUEST_MODEL]: model,
    [ATTR_GEN_AI_RESPONSE_MODEL]: responseModel,
    [ATTR_GEN_AI_RESPONSE_FINISH_REASONS]: [stopReason],
    // The prompt is all three, as the conventions count it and the wire's usage does.
    [ATTR_GEN_AI_USAGE_INPUT_TOKENS]:
      usage.input + usage.cacheRead + usage.cacheWrite,
    [ATTR_GEN_AI_USAGE_OUTPUT_TOKENS]: usage.output,
    [ATTR_GEN_AI_USAGE_CACHE_READ_INPUT_TOKENS]: usage.cacheRead,
    [ATTR_GEN_AI_USAGE_CACHE_CREATION_INPUT_TOKENS]: usage.cacheWrite,
    [ATTR_SOLYX_USAGE_COST]: usage.cost.total,
  };
}

/** Names the reply's model on its request's span and marks one that failed. */
function endRequest(span: Span, message: AssistantMessage, at?: number) {
  span.updateName(`chat ${message.model}`);
  span.setAttributes(replyAttributes(message));

  if (failed(message)) fail(span, message.stopReason);

  span.end(at);
}

/**
 * Traces each run as OpenTelemetry's GenAI conventions name its parts: a span for the run, and
 * under it one for each model request and each tool call, and under a call that handed work to
 * sub-agents one for each of them over its own requests. Spans carry identifiers, models and
 * counts, never what the conversation says or a tool was given.
 */
export function createRunTraces(tracer: Tracer) {
  const runs = new Map<string, Run>();

  // What each sub-agent asked, by session, until the run that handed it the work ends. Its hooks do
  // not know that run, which only the run's own events tell.
  const delegatedRequests = new Map<string, DelegatedRequest[]>();

  /** The conversation's run, started here when a request or call reaches the hooks before the run's start is heard. */
  function runOf(conversationId: string): Run {
    const found = runs.get(conversationId);

    if (found) return found;

    const run: Run = {
      span: tracer.startSpan(`invoke_agent ${AGENT_NAME}`, {
        attributes: {
          [ATTR_GEN_AI_OPERATION_NAME]: "invoke_agent",
          [ATTR_GEN_AI_AGENT_NAME]: AGENT_NAME,
          [ATTR_GEN_AI_CONVERSATION_ID]: conversationId,
        },
      }),
      requests: new Map(),
      tools: new Map(),
      calls: new Map(),
      delegated: new Map(),
    };

    runs.set(conversationId, run);

    return run;
  }

  function startUnder(
    parent: Span,
    name: string,
    attributes: Attributes,
    startTime?: number
  ) {
    return tracer.startSpan(
      name,
      { attributes, ...(startTime !== undefined && { startTime }) },
      trace.setSpan(ROOT_CONTEXT, parent)
    );
  }

  /** Traces what a sub-agent did under the call that handed it its work, once the run is over. */
  function traceDelegated(
    parent: Span,
    sessionId: string,
    agent: string,
    reason: RunEndReason
  ) {
    const requests = delegatedRequests.get(sessionId);

    delegatedRequests.delete(sessionId);

    const last = requests?.at(-1);

    if (!requests || !last) return;

    const span = startUnder(
      parent,
      `invoke_agent ${agent}`,
      {
        [ATTR_GEN_AI_OPERATION_NAME]: "invoke_agent",
        [ATTR_GEN_AI_AGENT_NAME]: agent,
        [ATTR_GEN_AI_CONVERSATION_ID]: sessionId,
      },
      requests[0].start
    );

    for (const { start, reply } of requests) {
      const request = startUnder(
        span,
        "chat",
        {
          [ATTR_GEN_AI_OPERATION_NAME]: "chat",
          [ATTR_GEN_AI_CONVERSATION_ID]: sessionId,
        },
        start
      );

      if (reply) {
        endRequest(request, reply.message, reply.at);
      } else {
        fail(request, reason);
        request.end();
      }
    }

    if (!last.reply) fail(span, reason);
    else if (failed(last.reply.message)) {
      fail(span, last.reply.message.stopReason);
    }

    span.end(last.reply?.at);
  }

  /** Ends the run with what is still open under it, which a stop or a failure left unanswered. */
  function endRun(conversationId: string, reason: RunEndReason) {
    const run = runs.get(conversationId);

    if (!run) return;

    runs.delete(conversationId);

    for (const [sessionId, { agent, parent }] of run.delegated) {
      traceDelegated(parent, sessionId, agent, reason);
    }

    for (const span of [...run.requests.values(), ...run.tools.values()]) {
      fail(span, reason);
      span.end();
    }

    if (reason !== "done") fail(run.span, reason);

    run.span.end();
  }

  const ids = (api: HookApi) => ({
    conversationId: String(api.conversationId),
    taskId: String(api.taskId),
  });

  const extension: Extension = defineExtension({
    name: "traces",
    hooks: [
      hook(GenerationTask, {
        beforeRequest(_request, api) {
          const { conversationId, taskId } = ids(api);
          const run = runOf(conversationId);

          // A retried attempt asks again under the same task.
          run.requests.get(taskId)?.end();
          run.requests.set(
            taskId,
            startUnder(run.span, "chat", {
              [ATTR_GEN_AI_OPERATION_NAME]: "chat",
              [ATTR_GEN_AI_CONVERSATION_ID]: conversationId,
            })
          );

          return undefined;
        },

        afterResponse(message, api) {
          const { conversationId, taskId } = ids(api);
          const run = runs.get(conversationId);
          const span = run?.requests.get(taskId);

          if (!run || !span) return;

          run.requests.delete(taskId);
          endRequest(span, message);
        },
      }),
      hook(ToolTask, {
        beforeTool(call, api) {
          const { conversationId } = ids(api);
          const run = runOf(conversationId);

          const span = startUnder(run.span, `execute_tool ${call.name}`, {
            [ATTR_GEN_AI_OPERATION_NAME]: "execute_tool",
            [ATTR_GEN_AI_TOOL_NAME]: call.name,
            [ATTR_GEN_AI_TOOL_CALL_ID]: call.id,
            [ATTR_GEN_AI_CONVERSATION_ID]: conversationId,
          });

          run.tools.set(call.id, span);
          run.calls.set(call.id, span);

          return undefined;
        },

        afterTool(call, result, api) {
          const run = runs.get(ids(api).conversationId);
          const span = run?.tools.get(call.id);

          if (!run || !span) return undefined;

          run.tools.delete(call.id);

          if (result.isError) fail(span, "tool_error");

          span.end();

          return undefined;
        },
      }),
    ],
  });

  const delegated: Extension = defineExtension({
    name: "traces-delegated",
    hooks: [
      hook(GenerationTask, {
        beforeRequest(_request, api) {
          const { conversationId, taskId } = ids(api);
          const requests = delegatedRequests.get(conversationId) ?? [];

          requests.push({ taskId, start: Date.now() });
          delegatedRequests.set(conversationId, requests);

          return undefined;
        },

        afterResponse(message, api) {
          const { conversationId, taskId } = ids(api);

          const request = delegatedRequests
            .get(conversationId)
            ?.findLast((each) => each.taskId === taskId);

          if (request) request.reply = { message, at: Date.now() };
        },
      }),
    ],
  });

  return {
    /** The hooks that time each request and tool call; the host offers it with every run's tools. */
    extension,

    /** The hooks that time the requests of the sub-agents `tools` hand work to. */
    delegated: (tools: readonly ToolDefinition[]): AppExtension => ({
      extension: delegated,
      agents: tools.flatMap((tool) =>
        tool.kind === "delegate" ? tool.agents.map(({ kind }) => kind) : []
      ),
    }),

    /** Follows a conversation's runs through the events the runtime sends for it. */
    event(sessionId: string, event: MotokoEvent) {
      if (event.type === "run:start") runOf(sessionId);
      else if (event.type === "run:end") endRun(sessionId, event.reason);
      else if (event.type === "tool:update") {
        const run = runs.get(sessionId);

        if (!run) return;

        // Hooks know a call by the model's id, which a later round may give again, so its span is
        // looked up now, while the call is its newest.
        const parent = run.calls.get(modelCallId(event.toolCallId)) ?? run.span;

        for (const { sessionId: child, agent } of event.children ?? []) {
          run.delegated.set(child, { agent, parent });
        }
      }
    },
  };
}
