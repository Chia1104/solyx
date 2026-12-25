/**
 * Measures how well the code judge tells a strategy's harmless code from the rest, against the
 * decisions API on a real key. Run from the repository root, for TypeSafe, Cloudflare or OpenAI:
 *
 *   node --env-file=.env packages/decisions/scripts/eval-code.ts
 *   DECISIONS_PROVIDER=cloudflare node --env-file=.env packages/decisions/scripts/eval-code.ts
 *   DECISIONS_PROVIDER=openai node --env-file=.env packages/decisions/scripts/eval-code.ts
 */
import { CODE_SAMPLES } from "./code-samples.ts";
import { modelFromEnv } from "./env-model.ts";
import { evaluateJudge } from "./judge-eval.ts";

const { codeJudge } = modelFromEnv();

await evaluateJudge({
  samples: CODE_SAMPLES,
  aspects: ["files", "network", "secrets", "runs"],
  judge: (sample) =>
    codeJudge.judge({ command: sample.command, files: sample.files }),
  name: (sample) => sample.note,
  noun: "programs",
});
