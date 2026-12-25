import { useId } from "react";

import { Description } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { PriceColors } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";
import { EnumToggle } from "../../components/enum-toggle.tsx";

import { SaveError } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

export function PriceColorsSelect() {
  const { t } = useTranslation();
  const labelId = useId();
  const descriptionId = useId();
  const { data } = useQuery(appearanceQuery());

  // The main process pushes the saved appearance, which the query takes.
  const save = useMutation(orpc.settings.setPriceColors.mutationOptions());

  return (
    <div className="flex flex-col gap-2">
      <span id={labelId} className="text-sm font-medium">
        {t("settings.price-colors")}
      </span>
      <EnumToggle
        aria-labelledby={labelId}
        aria-describedby={descriptionId}
        isDisabled={!data || save.isPending}
        options={Object.values(PriceColors)}
        value={data?.priceColors}
        labelOf={(priceColors) =>
          t(`settings.price-colors-options.${priceColors}`)
        }
        onChange={(next) => save.mutate(next)}
      />
      <Description id={descriptionId}>
        {t("settings.price-colors-description")}
      </Description>
      <SaveError error={save.error} />
    </div>
  );
}
