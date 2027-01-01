import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { noop } from "es-toolkit";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { AppChannel } from "@solyx/api/app-channel";
import { Market } from "@solyx/core/market";
import { OrderType, Side } from "@solyx/core/order";
import {
  ProposalSource,
  ProposalStatus,
  SubmissionFailureCode,
} from "@solyx/core/order-desk";
import { openUserData } from "@solyx/db/user";

import type { Host } from "../src/host.ts";
import { createConfigFile } from "../src/modules/settings/config-file.ts";
import { createServices } from "../src/services.ts";

import { fakeCipher } from "./fake-cipher.ts";

const MIGRATIONS = fileURLToPath(
  new URL("../../db/migrations", import.meta.url)
);

// The services read the migrations a build copies beside its bundle, which the source has none of.
vi.mock(import("../../db/src/connection.ts"), async (original) => {
  const { connect } = await original();

  return {
    connect: (path, folder, options) =>
      connect(path, join(MIGRATIONS, basename(folder)), options),
  };
});

// The services look ahead for what they will need, such as the exchanges' trading days.
vi.stubGlobal("fetch", () => Promise.reject(new Error("Offline")));

const unexpected = () => {
  throw new Error("Not reached as the services start");
};

const hostIn = (dataDir: string): Host => ({
  name: "Solyx Test",
  version: "0.0.0",
  channel: AppChannel.Test,
  locale: "en-US",
  dataDir,
  webRoot: dataDir,
  homeDir: dataDir,
  hasGlass: false,
  cipher: fakeCipher().cipher,
  updater: null,
  reportError: noop,
  chromiumFetch: unexpected,
  openFubonProcess: unexpected,
  openKernelProcess: unexpected,
  openAdapterProcess: unexpected,
  openExternal: unexpected,
  showWindow: unexpected,
  paintWindows: noop,
  tray: { hasWindows: () => true, quit: noop, show: noop, hide: noop },
  settings: {
    chooseFubonFile: unexpected,
    showItemInFolder: unexpected,
    about: unexpected,
    canReportCrashes: false,
    hasDock: false,
  },
  restart: unexpected,
  trashItem: unexpected,
});

/** Starts the services over an order the app quit while sending under the mandate, on the config file `config`. */
async function startAfterCutOff(config: string) {
  const directory = await mkdtemp(join(tmpdir(), "solyx-services-"));

  onTestFinished(() => rm(directory, { recursive: true, force: true }));

  const dataDir = join(directory, "data");
  const configFile = join(directory, "config.json");

  await mkdir(dataDir);
  await writeFile(configFile, config);

  const before = openUserData(join(dataDir, "user.sqlite"), "user");

  before.proposals.add({
    id: "cut-off",
    broker: "paper",
    order: {
      instrument: { market: Market.TW, symbol: "2330" },
      side: Side.Buy,
      quantity: 1000,
      type: OrderType.Limit,
      limitPrice: 980,
    },
    source: ProposalSource.Agent,
    rationale: "",
    basis: null,
    premise: null,
    mandate: { shadow: false, violations: [] },
    createdAt: 0,
    status: ProposalStatus.Submitting,
    violations: [],
  });
  before.close();

  const services = createServices(
    createConfigFile(configFile),
    hostIn(dataDir)
  );

  onTestFinished(async () => {
    services.tray.close();
    await services.devices.close();
    await services.agent.close();
    await services.sandbox?.close();
    await services.telemetry.close();
  });

  return services;
}

test("an order cut off under the mandate locks orders as the app starts", async () => {
  const { desk, config } = await startAfterCutOff("{}");

  expect(desk.list()).toMatchObject([
    {
      status: ProposalStatus.Failed,
      failure: { code: SubmissionFailureCode.Interrupted },
    },
  ]);
  expect(config.read().trading.locked).toBe(true);
});

test("the app starts even where that lock cannot be saved", async () => {
  const { desk } = await startAfterCutOff("{ not JSON");

  expect(desk.list()).toMatchObject([{ status: ProposalStatus.Failed }]);
});
