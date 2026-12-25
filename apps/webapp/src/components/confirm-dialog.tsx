import type { ReactNode } from "react";

import { AlertDialog, Button } from "@heroui/react";
import { useTranslation } from "react-i18next";

import { ErrorAlert } from "./error-alert.tsx";

/**
 * Asks before doing what cannot be undone, saying why in place if it fails. Only its buttons close
 * it, and Cancel waits while the action runs, since leaving would not stop it.
 */
export function ConfirmDialog({
  trigger,
  isOpen,
  onOpenChange,
  title,
  children,
  confirmLabel,
  variant = "danger",
  isPending,
  error,
  errorTitle,
  onConfirm,
}: {
  /** The button that opens it; without one, `isOpen` alone does. */
  trigger?: ReactNode;
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  variant?: "danger" | "secondary";
  isPending: boolean;
  error: Error | null;
  errorTitle: string;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();

  return (
    <AlertDialog isOpen={isOpen} onOpenChange={onOpenChange}>
      {trigger}
      <AlertDialog.Backdrop>
        <AlertDialog.Container>
          <AlertDialog.Dialog className="sm:max-w-100">
            <AlertDialog.Header>
              <AlertDialog.Heading>{title}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body className="flex flex-col gap-3">
              {children}
              {error ? (
                <ErrorAlert title={errorTitle} description={error.message} />
              ) : null}
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary" isDisabled={isPending}>
                {t("common.cancel")}
              </Button>
              <Button
                variant={variant}
                isPending={isPending}
                onPress={onConfirm}>
                {confirmLabel}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
