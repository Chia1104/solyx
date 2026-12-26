import type { JsonValue } from "@earendil-works/chord/json";
import { CodemodeSandbox, loadQuickJSWasm } from "@earendil-works/pi-codemode";
import type {
  CodemodeResult,
  CodemodeSandboxOptions,
  CodemodeStoreWrites,
  CodemodeTool,
} from "@earendil-works/pi-codemode";
import { omit } from "es-toolkit";
import * as z from "zod";

/**
 * Where a bundled host ships QuickJS and the worker's entry, since neither is on disk beside a
 * bundle; left out, the installed packages' own files are used.
 */
export interface ScriptFiles {
  wasm: string;
  worker: URL;
}

/** What one script can reach and how long it may run. */
export interface ScriptScope {
  /** Functions a script calls as `tools.<name>`. */
  tools?: CodemodeTool[];
  /** Functions a script calls by name, such as `indicators.sma`. */
  globals?: CodemodeTool[];
  /** @default no deadline */
  timeoutMs?: number;
  signal?: AbortSignal;
  /** What the script reads with `load`; what it stores comes back with its result. */
  store?: Readonly<Record<string, JsonValue>>;
}

/** How a script ended, with what it printed and returned, or how it failed, as the model reads it. */
export type ScriptResult =
  | { ok: true; output: string; storeWrites: CodemodeStoreWrites }
  | { ok: false; output: string };

const MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

// What a script printed, and how it ended, each reach the model whole up to here.
const MAX_OUTPUT_CHARS = 20_000;

/**
 * A function scripts call, whose arguments are parsed since a script may pass anything. `output` is
 * left out where a `signature` already declares what it returns.
 */
export function scriptFunction<
  Input extends z.ZodType,
  Output extends z.ZodType,
>(
  spec: Pick<CodemodeTool, "name" | "description" | "spread" | "signature"> & {
    input: Input;
    output?: Output;
    /** `signal` aborts once the script no longer waits: it ended, passed its deadline or was stopped. */
    run(
      input: z.infer<Input>,
      signal: AbortSignal
    ): Promise<z.input<Output>> | z.input<Output>;
  }
): CodemodeTool {
  return {
    ...omit(spec, ["input", "output", "run"]),
    inputSchema: z.toJSONSchema(spec.input, { io: "input" }),
    outputSchema: spec.output && z.toJSONSchema(spec.output),
    async execute(args, { signal }) {
      const parsed = spec.input.safeParse(args ?? {});

      if (!parsed.success) throw new Error(z.prettifyError(parsed.error));

      return spec.run(parsed.data, signal);
    },
  };
}

const capped = (text: string) =>
  text.length > MAX_OUTPUT_CHARS
    ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n… cut at ${MAX_OUTPUT_CHARS} characters; aggregate in the script and print less`
    : text;

/** Why a script failed or what it returned, if anything. */
function endingText(result: CodemodeResult, timeoutMs: number) {
  if (!result.ok) {
    return result.error.kind === "timeout"
      ? `The script ran past ${timeoutMs / 1000} seconds and was stopped`
      : (result.error.stack ?? result.error.message);
  }

  return result.value === undefined
    ? ""
    : `Result: ${JSON.stringify(result.value)}`;
}

/** What a script printed, then how it ended, each cut on its own so a chatty script keeps its error. */
function outputText(result: CodemodeResult, timeoutMs: number) {
  const printed = result.output
    .flatMap((item) => (item.type === "text" ? [item.text] : []))
    .join("\n");

  return (
    [printed, endingText(result, timeoutMs)]
      .filter((text) => text !== "")
      .map(capped)
      .join("\n") || "The script printed nothing and returned nothing."
  );
}

/**
 * Runs the agent's own JavaScript in a QuickJS VM (pi-codemode), each script on a worker thread
 * of its own with a memory limit, reaching only what its scope gives it. Nothing loads before the
 * first script runs or the durable sandbox is asked for.
 */
export function createScriptRunner(files?: ScriptFiles) {
  /** Sandboxes of scripts still running, which `close` stops. */
  const live = new Set<CodemodeSandbox>();
  let durable: CodemodeSandbox | undefined;

  const open = (options: CodemodeSandboxOptions) =>
    new CodemodeSandbox({
      ...options,
      memoryLimitBytes: MEMORY_LIMIT_BYTES,
      ...(files && {
        wasm: loadQuickJSWasm(files.wasm),
        workerUrl: files.worker,
      }),
    });

  return {
    /** Never rejects for the script's own failure, which its result tells. */
    async run(code: string, scope: ScriptScope): Promise<ScriptResult> {
      const timeoutMs = scope.timeoutMs ?? Number.POSITIVE_INFINITY;

      const sandbox = open({
        tools: scope.tools,
        globals: scope.globals,
        timeoutMs,
      });

      live.add(sandbox);

      let result: CodemodeResult;

      try {
        result = await sandbox.execute(code, {
          signal: scope.signal,
          store: scope.store,
        });
      } finally {
        live.delete(sandbox);
        await sandbox.close();
      }

      const output = outputText(result, timeoutMs);

      return result.ok
        ? { ok: true, output, storeWrites: result.storeWrites }
        : { ok: false, output };
    },

    /**
     * The one sandbox pi-durable's code mode runs its scripts in, each in a VM of its own. A
     * script it is closed under carries on in the next sandbox once its run resumes.
     */
    sandbox: () => (durable ??= open({})),

    /** Stops scripts still running, as the app quits. */
    async close() {
      await Promise.all(
        [...live, ...(durable ? [durable] : [])].map((sandbox) =>
          sandbox.close()
        )
      );
    },
  };
}

export type ScriptRunner = ReturnType<typeof createScriptRunner>;
