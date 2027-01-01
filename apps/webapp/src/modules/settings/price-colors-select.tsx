import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { PriceColors } from "@solyx/api/settings";

import { orpc } from "../../app/rpc.ts";

import { SaveError, ToggleRow } from "./settings-list.tsx";
import { appearanceQuery } from "./settings-query.ts";

export function PriceColorsRow() {
  const { t } = useTranslation();
  const { data } = useQuery(appearanceQuery());

  const save = useMutation(orpc.settings.setPriceColors.mutationOptions());

  return (
    <ToggleRow
      label={t("settings.price-colors")}
      description={t("settings.price-colors-description")}
      isDisabled={!data || save.isPending}
      options={Object.values(PriceColors)}
      value={data?.priceColors}
      labelOf={(priceColors) =>
        t(`settings.price-colors-options.${priceColors}`)
      }
      onChange={(next) => save.mutate(next)}>
      <SaveError error={save.error} />
    </ToggleRow>
  );
}
