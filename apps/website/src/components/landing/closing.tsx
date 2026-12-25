import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { langParam, useLocale } from "../../lib/i18n.ts";
import { GITHUB_URL } from "../../lib/links.ts";
import { Logo } from "../logo.tsx";
import { pill } from "../ui/button.tsx";

import { SheetRow } from "./sheet.tsx";

export function Closing() {
  const { t } = useTranslation();
  const locale = useLocale();

  return (
    <SheetRow className="px-6 pt-24 pb-28 text-center">
      <Logo className="mx-auto size-14" />
      <h2 className="mt-6 text-[clamp(2rem,4.4vw,3rem)] leading-[1.04] font-[470] tracking-[-0.025em] text-balance [font-stretch:108%]">
        {t("closing.title")}
      </h2>
      <p className="text-muted-foreground mx-auto mt-4 max-w-[32em] text-lg leading-relaxed text-pretty">
        {t("closing.lede")}
      </p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          to="/{-$lang}/download"
          params={{ lang: langParam(locale) }}
          className={pill("foreground")}>
          {t("hero.download")}
        </Link>
        <a href={GITHUB_URL} className={pill("outline")}>
          {t("closing.github")}
        </a>
      </div>
    </SheetRow>
  );
}
