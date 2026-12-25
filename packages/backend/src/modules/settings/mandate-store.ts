import { MANDATE_SECRET } from "@solyx/api/settings";
import { mandateSchema } from "@solyx/core/mandate";
import type { Mandate } from "@solyx/core/mandate";
import { parseJson } from "@solyx/utils/json";

import type { SecretStore } from "./secret-store.ts";

/**
 * The user's trading mandate, sealed with the secrets and held decrypted here, so the order desk
 * reads it at every proposal without waiting. None is held until it has been read, so an order
 * proposed as the app starts waits for the user.
 */
export function createMandateStore(secrets: SecretStore) {
  let current: Mandate | null = null;
  // Set once the user saved or revoked one, so a read still under way never brings back what it replaced.
  let changed = false;

  async function load() {
    const sealed = await secrets.get(MANDATE_SECRET);

    if (changed || sealed === undefined) return;

    current = parseJson(sealed, mandateSchema) ?? null;
  }

  void load();

  return {
    current: (): Mandate | null => current,

    async save(mandate: Mandate) {
      await secrets.save(MANDATE_SECRET, JSON.stringify(mandate));
      current = mandate;
      changed = true;
    },

    async revoke() {
      await secrets.delete(MANDATE_SECRET);
      current = null;
      changed = true;
    },
  };
}

export type MandateStore = ReturnType<typeof createMandateStore>;
