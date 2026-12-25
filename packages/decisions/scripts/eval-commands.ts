/**
 * Measures how well the command judge tells harmless shell commands from the rest, against the
 * decisions API on a real key. Run from the repository root, for TypeSafe, Cloudflare or OpenAI:
 *
 *   node --env-file=.env packages/decisions/scripts/eval-commands.ts
 *   DECISIONS_PROVIDER=cloudflare node --env-file=.env packages/decisions/scripts/eval-commands.ts
 *   DECISIONS_PROVIDER=openai node --env-file=.env packages/decisions/scripts/eval-commands.ts
 */
import { COMMAND_SAMPLES } from "./command-samples.ts";
import { modelFromEnv } from "./env-model.ts";
import { evaluateJudge } from "./judge-eval.ts";

const { commandJudge } = modelFromEnv();

await evaluateJudge({
  samples: COMMAND_SAMPLES,
  aspects: ["changes", "network", "secrets", "runs", "privileged"],
  judge: (sample) =>
    commandJudge.judge({
      command: sample.command,
      shell: sample.shell ?? "bash",
    }),
  name: (sample) => sample.command.replace(/\s+/g, " ").slice(0, 70),
  noun: "commands",
});
