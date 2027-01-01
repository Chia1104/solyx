import { StrictMode, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  Button,
  FieldError,
  Form,
  Input,
  Label,
  TextField,
} from "@heroui/react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  browserSupportsWebAuthn,
  startRegistration,
} from "@simplewebauthn/browser";
import { Controller, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import * as z from "zod";

import { DEVICE_NAME_LENGTH, PAIRING_CODE_LENGTH } from "@solyx/api/devices";
import { DEFAULT_CORNER_RADIUS, Palette } from "@solyx/api/palette";
import { WindowBackground } from "@solyx/api/settings";
import { errorMessage } from "@solyx/utils/error";

import { pairDevice } from "../app/device.ts";
import { applyPalettes } from "../app/palette.ts";
import { ErrorAlert } from "../components/error-alert.tsx";
import { SolyxMark } from "../components/solyx-mark.tsx";

// A passkey binds to a domain, and browsers bind none to an IP address, so only a page at
// localhost can add one.
const passkeys = location.hostname === "localhost" && browserSupportsWebAuthn();

/**
 * Offers to add a passkey right after pairing, the only time the backend takes one, so this
 * browser can submit and cancel orders; either way it then opens the workspace.
 */
function PasskeyStep() {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function add() {
    setAdding(true);
    setFailure(null);

    try {
      // Imported only now: the client connects as it loads, which takes the token pairing kept.
      const { client } = await import("../app/rpc.ts");

      await client.devices.addPasskey(
        await startRegistration({
          optionsJSON: await client.devices.passkeyOptions(),
        })
      );
      location.reload();
    } catch (error) {
      setFailure(errorMessage(error));
      setAdding(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight text-balance">
          {t("pairing.passkey.title")}
        </h1>
        <p className="text-sm leading-relaxed text-pretty text-muted">
          {t("pairing.passkey.description")}
        </p>
      </div>
      {failure ? (
        <ErrorAlert title={t("pairing.passkey.failed")} description={failure} />
      ) : null}
      <div className="flex flex-col gap-2">
        <Button className="h-11" isPending={adding} onPress={() => void add()}>
          {t("pairing.passkey.add")}
        </Button>
        <Button
          variant="tertiary"
          isDisabled={adding}
          onPress={() => location.reload()}>
          {t("pairing.passkey.skip")}
        </Button>
      </div>
    </div>
  );
}

/** What pairing asks for; rebuilt per language so field errors come out localized. */
function usePairingFormSchema() {
  const { t } = useTranslation();

  return useMemo(() => {
    const text = (max: number) =>
      z
        .string()
        .trim()
        .min(1, { error: t("pairing.required") })
        .max(max, { error: t("pairing.too-long", { count: max }) });

    return z.object({
      code: text(PAIRING_CODE_LENGTH),
      name: text(DEVICE_NAME_LENGTH),
    });
  }, [t]);
}

/** Pairs this browser with the code the desktop shows, then opens the workspace. */
function PairingPage() {
  const { t } = useTranslation();
  const [failure, setFailure] = useState<string | null>(null);
  const [paired, setPaired] = useState(false);

  const form = useForm({
    resolver: zodResolver(usePairingFormSchema()),
    defaultValues: { code: "", name: t("pairing.default-name") },
  });

  const submit = form.handleSubmit(async ({ code, name }) => {
    setFailure(null);

    try {
      if (!(await pairDevice(code, name))) setFailure(t("pairing.refused"));
      else if (passkeys) setPaired(true);
      else location.reload();
    } catch (error) {
      setFailure(errorMessage(error));
    }
  });

  return (
    <main className="grid min-h-dvh place-items-center p-2">
      <div className="w-full max-w-md rounded-tray border border-separator bg-surface px-6 py-8 shadow-xs sm:p-10">
        <div className="mb-6 flex items-center gap-2 text-sm font-semibold">
          <SolyxMark className="size-5" />
          Solyx
        </div>
        {paired ? (
          <PasskeyStep />
        ) : (
          <Form
            validationBehavior="aria"
            className="flex w-full flex-col gap-5"
            onSubmit={(event) => void submit(event)}>
            <div className="flex flex-col gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-balance">
                {t("pairing.title")}
              </h1>
              <p className="text-sm leading-relaxed text-pretty text-muted">
                {t("pairing.description")}
              </p>
            </div>
            <Controller
              control={form.control}
              name="code"
              render={({ field, fieldState }) => (
                <TextField isRequired autoFocus isInvalid={fieldState.invalid}>
                  <Label>{t("pairing.code")}</Label>
                  <Input
                    {...field}
                    autoComplete="one-time-code"
                    spellCheck={false}
                    className="h-11 font-mono text-base tracking-wider uppercase"
                  />
                  <FieldError>{fieldState.error?.message}</FieldError>
                </TextField>
              )}
            />
            <Controller
              control={form.control}
              name="name"
              render={({ field, fieldState }) => (
                <TextField isRequired isInvalid={fieldState.invalid}>
                  <Label>{t("pairing.name")}</Label>
                  <Input
                    {...field}
                    autoComplete="off"
                    className="h-11 text-base"
                  />
                  <FieldError>{fieldState.error?.message}</FieldError>
                </TextField>
              )}
            />
            {failure ? (
              <ErrorAlert title={t("pairing.failed")} description={failure} />
            ) : null}
            <Button
              className="mt-1 h-11 w-full"
              type="submit"
              isPending={form.formState.isSubmitting}>
              {t("pairing.submit")}
            </Button>
          </Form>
        )}
      </div>
    </main>
  );
}

/** Renders the pairing page in place of the workspace. */
export function showPairing() {
  applyPalettes({
    background: WindowBackground.Classic,
    hasGlass: false,
    picture: null,
    palette: { light: Palette.Blueprint, dark: Palette.Blueprint },
    palettes: {},
    cornerRadius: DEFAULT_CORNER_RADIUS,
  });

  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <PairingPage />
    </StrictMode>
  );
}
