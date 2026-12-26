import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

import { noop } from "es-toolkit";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { MANDATE_SECRET, TradingBroker } from "@solyx/api/settings";
import type { Mandate } from "@solyx/core/mandate";
import { Market } from "@solyx/core/market";
import { Side } from "@solyx/core/order";

import { createMandateStore } from "../src/modules/settings/mandate-store.ts";
import { createSecretStore } from "../src/modules/settings/secret-store.ts";

import { fakeCipher } from "./fake-cipher.ts";

const MANDATE: Mandate = {
  broker: TradingBroker.Paper,
  shadow: true,
  expiresAt: Date.UTC(2026, 11, 31),
  listings: [{ market: Market.TW, symbol: "2330" }],
  sides: [Side.Sell],
  maxOrderValue: { TWD: 500_000 },
  maxDayValue: { TWD: 1_000_000 },
  maxDayOrders: 4,
};

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "solyx-mandate-"));
});

afterEach(() => rm(directory, { recursive: true, force: true }));

/** The store as the app starts on `sealed`, where decrypting a secret waits for `release`. */
async function start(sealed: Partial<Mandate>) {
  const { cipher } = fakeCipher();
  let open: () => void = noop;

  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });

  const secrets = createSecretStore(join(directory, "secrets.json"), {
    ...cipher,
    async decrypt(encrypted) {
      await opened;

      return cipher.decrypt(encrypted);
    },
  });

  await secrets.save(MANDATE_SECRET, JSON.stringify(sealed));

  const reads = vi.spyOn(secrets, "get");
  const mandates = createMandateStore(secrets);

  /** Lets every read answer, and waits until the store has heard each. */
  async function release() {
    open();
    await Promise.all(reads.mock.results.map(({ value }) => value));
    await Promise.resolve();
  }

  return { secrets, mandates, release };
}

test("a mandate saved before is in force once it has been read", async () => {
  const { mandates, release } = await start(MANDATE);

  expect(mandates.current()).toBeNull();

  await release();

  expect(mandates.current()).toEqual(MANDATE);
});

test("a sealed mandate that does not parse reads as none", async () => {
  const { mandates, release } = await start({ broker: TradingBroker.Paper });

  await release();

  expect(mandates.current()).toBeNull();
});

test("a mandate revoked right after it was saved stays revoked, whatever read was still under way", async () => {
  const { secrets, mandates, release } = await start(MANDATE);

  await mandates.save(MANDATE);
  await mandates.revoke();

  // Nothing is left to decrypt, so this answers while the reads before the revoke still wait.
  expect(await secrets.get(MANDATE_SECRET)).toBeUndefined();

  await release();

  expect(mandates.current()).toBeNull();
});

test("a mandate revoked while a save of it is still encrypting ends revoked", async () => {
  const { cipher } = fakeCipher();
  let finish: () => void = noop;

  const encrypting = new Promise<void>((resolve) => {
    finish = resolve;
  });

  const secrets = createSecretStore(join(directory, "secrets.json"), {
    ...cipher,
    async encrypt(plainText) {
      await encrypting;

      return cipher.encrypt(plainText);
    },
  });

  const mandates = createMandateStore(secrets);
  const saving = mandates.save(MANDATE);
  const revoking = mandates.revoke();

  // A revoke that did not wait for the save would be written by now.
  await setTimeout(20);
  finish();
  await Promise.all([saving, revoking]);

  expect(mandates.current()).toBeNull();
  expect(await secrets.get(MANDATE_SECRET)).toBeUndefined();
});
