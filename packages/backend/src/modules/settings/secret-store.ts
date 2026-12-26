import { Mutex, omit, zipObject } from "es-toolkit";
import * as z from "zod";

import { Secret, SecretState } from "@solyx/api/settings";
import type { SecretKey } from "@solyx/api/settings";
import { readJson, writeFileAtomic } from "@solyx/utils/server";

interface Decrypted {
  plainText: string;
  /** The OS rotated its key; storing the value again moves it to the new key. */
  shouldReEncrypt: boolean;
}

/** Encrypts with a key the OS keeps, so the ciphertext on disk is useless anywhere else. */
export interface SecretCipher {
  /** False where the OS offers no secret store to protect that key. */
  isAvailable(): Promise<boolean>;
  encrypt(plainText: string): Promise<Buffer>;
  decrypt(encrypted: Buffer): Promise<Decrypted>;
}

// Base64 ciphertext per secret id; ids the app no longer knows are ignored.
const secretFileSchema = z.record(z.string(), z.base64());

type SecretFile = z.infer<typeof secretFileSchema>;

/** Saved secrets as one file of ciphertext; values are decrypted only in the main process, on demand. */
export function createSecretStore(file: string, cipher: SecretCipher) {
  // A change encrypts, reads and rewrites the file, so changes run one at a time and land in the
  // order they were asked for.
  const mutex = new Mutex();
  const listeners = new Set<(secret: SecretKey) => void>();

  function changed(secret: SecretKey) {
    for (const listener of listeners) listener(secret);
  }

  // Nothing in a file that no longer parses can be decrypted, so the next save replaces it.
  const read = async (): Promise<SecretFile> =>
    (await readJson(file, secretFileSchema)) ?? {};

  const write = (entries: SecretFile) =>
    writeFileAtomic(file, JSON.stringify(entries), { mode: 0o600 });

  /** Runs `change` once those asked for before it are done. */
  async function inTurn(change: () => Promise<void>) {
    await mutex.acquire();

    try {
      await change();
    } finally {
      mutex.release();
    }
  }

  async function decrypt(entry: string): Promise<Decrypted | undefined> {
    try {
      return await cipher.decrypt(Buffer.from(entry, "base64"));
    } catch {
      return undefined;
    }
  }

  async function stateOf(entry: string | undefined): Promise<SecretState> {
    if (entry === undefined) return SecretState.Missing;

    return (await decrypt(entry)) === undefined
      ? SecretState.Unreadable
      : SecretState.Saved;
  }

  async function encrypt(value: string) {
    if (!(await cipher.isAvailable())) {
      throw new Error("This system has no secure storage to save secrets in");
    }

    return (await cipher.encrypt(value)).toString("base64");
  }

  return {
    available: () => cipher.isAvailable(),

    async save(secret: SecretKey, value: string) {
      await inTurn(async () => {
        const encrypted = await encrypt(value);

        await write({ ...(await read()), [secret]: encrypted });
      });
      changed(secret);
    },

    async delete(secret: SecretKey) {
      await inTurn(async () => write(omit(await read(), [secret])));
      changed(secret);
    },

    /** Calls `listener` after each save or delete, so whoever reads a secret can follow it. */
    onChange(listener: (secret: SecretKey) => void): () => void {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },

    /** The decrypted value, or `undefined` when it is missing or unreadable. */
    async get(secret: SecretKey): Promise<string | undefined> {
      const entry = (await read())[secret];
      const decrypted = entry === undefined ? undefined : await decrypt(entry);

      // The value stays the same, so nobody hears about it.
      if (decrypted?.shouldReEncrypt) {
        try {
          await inTurn(async () => {
            const encrypted = await encrypt(decrypted.plainText);
            const entries = await read();

            // One saved or deleted since stands.
            if (entries[secret] === entry)
              await write({ ...entries, [secret]: encrypted });
          });
        } catch {
          // Best effort: the current ciphertext still decrypts with the previous key.
        }
      }

      return decrypted?.plainText;
    },

    /** The keys saved, without decrypting anything. */
    saved: async (): Promise<string[]> => Object.keys(await read()),

    /** One secret's state, decrypting only it. */
    state: async (secret: SecretKey): Promise<SecretState> =>
      stateOf((await read())[secret]),

    async states(): Promise<Record<Secret, SecretState>> {
      const entries = await read();
      const secrets = Object.values(Secret);

      return zipObject(
        secrets,
        await Promise.all(secrets.map((secret) => stateOf(entries[secret])))
      );
    },
  };
}

export type SecretStore = ReturnType<typeof createSecretStore>;
