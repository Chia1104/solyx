import { useState } from "react";

import { Button } from "@heroui/react";

/** A button that does what it names only when pressed a second time, since it cannot be undone. */
export function ArmedButton({
  label,
  confirm,
  isPending,
  onConfirm,
}: {
  label: string;
  confirm: string;
  isPending: boolean;
  onConfirm: () => void;
}) {
  const [armed, setArmed] = useState(false);

  return (
    <Button
      size="sm"
      variant={armed ? "danger-soft" : "tertiary"}
      isPending={isPending}
      onPress={() => {
        if (armed) onConfirm();
        else setArmed(true);
      }}
      onBlur={() => setArmed(false)}>
      {armed ? confirm : label}
    </Button>
  );
}
