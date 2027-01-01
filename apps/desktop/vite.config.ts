import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

import { debounce, omit } from "es-toolkit";
import { defineConfig } from "vite-plus";
import type { PackUserConfig } from "vite-plus/pack";

const MAIN_BUNDLE = "dist/main/index.mjs";

const PRELOAD_BUNDLE = "dist/preload/index.cjs";

const BACKEND_BUNDLE = "dist/utility/backend.mjs";

// Set by scripts/dev.mjs, which serves `@solyx/webapp` on it. Electron then loads the renderer from
// the dev server and restarts after every successful main, preload and backend build.
const rendererUrl = process.env.SOLYX_RENDERER_URL;

const isDev = Boolean(rendererUrl);

let electron: ChildProcess | undefined;

// Main and preload build in parallel; debounce so one change restarts Electron once.
const restartElectron = debounce(() => {
  if (
    ![MAIN_BUNDLE, PRELOAD_BUNDLE, BACKEND_BUNDLE].every((bundle) =>
      existsSync(bundle)
    )
  )
    return;
  electron?.kill();
  // SAFETY: outside Electron, the `electron` package's entry exports the path to its binary.
  const electronBinary = createRequire(import.meta.url)("electron") as string;
  // Terminals hosted by Electron apps export this, which would boot Electron as plain Node.
  const env = omit(process.env, ["ELECTRON_RUN_AS_NODE"]);
  electron = spawn(electronBinary, ["."], { stdio: "inherit", env });
}, 200);

// The agent's scripts run in QuickJS, whose wasm ships beside the backend's bundle.
const quickjsWasm = createRequire(
  import.meta.resolve("@earendil-works/pi-codemode")
).resolve("quickjs-wasi/quickjs.wasm");

// Photon scales the images a message carries in a worker, which reads its wasm from beside the backend.
const photonWasm = createRequire(
  import.meta.resolve("@earendil-works/pi-durable/images")
).resolve("@silvia-odwyer/photon/photon_rs_bg.wasm");

// A PDF's thread reads pdf.js's CMaps, for fonts that name one, from beside the backend.
const pdfCmaps = fileURLToPath(
  new URL("cmaps", import.meta.resolve("pdfjs-dist/package.json"))
);

// The kernel's process loads its native build from beside its bundle.
const kernelBuild = fileURLToPath(
  new URL("solyx-kernel.node", import.meta.resolve("@solyx/kernel/kernel"))
);

// On Linux the shell's sandbox finds its seccomp filter in `vendor` beside the backend's bundle;
// without it a command could reach the session bus and the keyring behind it.
const seccompFilters = fileURLToPath(
  new URL(
    "../vendor/seccomp",
    import.meta.resolve("@anthropic-ai/sandbox-runtime")
  )
);

// The adapter and the SDK it is built on each ship under a license of their own.
const claudeAdapter = import.meta
  .resolve("@agentclientprotocol/claude-agent-acp/package.json");

const claudeSdk = pathToFileURL(
  createRequire(claudeAdapter).resolve("@anthropic-ai/claude-agent-sdk")
);

const nodeBundle: PackUserConfig = {
  platform: "node",
  // Workspace packages ship TS sources, so they are inlined; Electron is provided at runtime.
  deps: { neverBundle: ["electron"], alwaysBundle: [/^@solyx\//] },
  onSuccess: isDev ? restartElectron : undefined,
};

export default defineConfig({
  // Installers are never replayed from a cache, and tracking the files that 7-Zip and NSIS touch
  // stalls packaging on Windows.
  run: {
    tasks: {
      // The kernel's build ships beside the backend's bundle, so it is built first.
      dev: {
        command: "node scripts/dev.mjs",
        dependsOn: ["@solyx/kernel#build"],
        cache: false,
      },
      // The package workflow's Sentry DSN is written into the main bundle, so it reaches the task.
      build: {
        command: "vp pack",
        dependsOn: ["@solyx/webapp#build", "@solyx/kernel#build"],
        cache: { env: ["SENTRY_DSN"] },
      },
      package: {
        command:
          "electron-builder --config build/electron-builder.yml --publish never",
        dependsOn: ["build"],
        cache: false,
      },
      "package:nightly": {
        command:
          "electron-builder --config build/electron-builder.nightly.yml --publish never",
        dependsOn: ["build"],
        cache: false,
      },
      // Unpacked, since it only runs on the computer it was built on.
      "package:test": {
        command:
          "electron-builder --config build/electron-builder.test.yml --publish never --dir",
        dependsOn: ["build"],
        cache: false,
      },
    },
  },
  pack: [
    {
      ...nodeBundle,
      entry: { index: "src/main/index.ts" },
      outDir: "dist/main",
      format: "esm",
      // Empty in development and forks, which then have nowhere to send crash reports.
      env: { SENTRY_DSN: process.env.SENTRY_DSN ?? "" },
      // The tray and the windows read their icons beside the bundle, and a window loads the renderer
      // from `dist/renderer`, which development serves instead.
      copy: [
        { from: "resources/icon.png", to: "dist/main" },
        { from: "resources/trayTemplate.png", to: "dist/main" },
        { from: "resources/trayTemplate@2x.png", to: "dist/main" },
        ...(isDev
          ? []
          : [{ from: "../webapp/dist", to: "dist", rename: "renderer" }]),
      ],
    },
    {
      ...nodeBundle,
      entry: { index: "src/preload/index.ts" },
      outDir: "dist/preload",
      // Sandboxed preloads cannot be ES modules.
      format: "cjs",
    },
    {
      ...nodeBundle,
      // A program of its own beside the app's, which shares no chunk with the app's bundles.
      entry: { "claude-code": "src/utility/claude-code.ts" },
      outDir: "dist/adapter",
      format: "esm",
      copy: [
        {
          from: fileURLToPath(new URL("LICENSE", claudeAdapter)),
          to: "dist/adapter",
          rename: "LICENSE.claude-agent-acp",
        },
        {
          from: fileURLToPath(new URL("LICENSE.md", claudeSdk)),
          to: "dist/adapter",
          rename: "LICENSE.claude-agent-sdk.md",
        },
      ],
    },
    {
      ...nodeBundle,
      entry: {
        backend: "src/utility/backend.ts",
        fubon: "src/utility/fubon.ts",
        kernel: "src/utility/kernel.ts",
      },
      outDir: "dist/utility",
      format: "esm",
      // drizzle's migrator reads SQL files at runtime, so they ship beside the backend's bundle.
      copy: [
        { from: "../../packages/db/migrations", to: "dist/utility" },
        { from: quickjsWasm, to: "dist/utility" },
        { from: photonWasm, to: "dist/utility" },
        { from: pdfCmaps, to: "dist/utility", rename: "cmaps" },
        { from: kernelBuild, to: "dist/utility" },
        ...(process.platform === "linux"
          ? [{ from: seccompFilters, to: "dist/utility/vendor" }]
          : []),
      ],
    },
    {
      ...nodeBundle,
      entry: {
        script: fileURLToPath(
          import.meta.resolve("@solyx/backend/worker/script")
        ),
        backup: fileURLToPath(
          import.meta.resolve("@solyx/backend/worker/backup")
        ),
        images: fileURLToPath(
          import.meta.resolve("@solyx/backend/worker/images")
        ),
        pdf: fileURLToPath(import.meta.resolve("@solyx/backend/worker/pdf")),
      },
      outDir: "dist/worker",
      format: "esm",
    },
  ],
});
