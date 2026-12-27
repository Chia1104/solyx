import type { ReactNode } from "react";

import { useTranslation } from "react-i18next";

import type { CompanyProfile as Profile, Officer } from "@solyx/core/company";

import { numberFormats } from "../market/number-formats.ts";

/** What a company does, in its source's words, over what it is on record as. */
export function CompanyProfile({ profile }: { profile: Profile }) {
  const { t, i18n } = useTranslation();
  const { wholeAmount } = numberFormats(i18n.language);

  const facts = [
    { key: "name", value: profile.name },
    { key: "founded", value: profile.founded },
    { key: "listed-on", value: profile.listedOn },
    {
      key: "employees",
      value:
        profile.employees === null
          ? null
          : wholeAmount.format(profile.employees),
    },
    { key: "address", value: profile.address },
    {
      key: "website",
      value: profile.website && (
        <a
          href={profile.website}
          target="_blank"
          rel="noreferrer"
          className="break-all hover:underline">
          {new URL(profile.website).hostname}
        </a>
      ),
    },
  ] as const satisfies { key: string; value: ReactNode }[];

  return (
    <div className="flex flex-col gap-4">
      <p
        className={
          profile.description === null
            ? "text-sm text-muted"
            : "max-w-prose text-sm leading-6 text-pretty"
        }>
        {profile.description ?? t("fundamentals.company.no-description")}
      </p>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
        {facts.map(({ key, value }) =>
          value === null ? null : (
            <div key={key} className="col-span-2 grid grid-cols-subgrid">
              <dt className="text-muted">
                {t(`fundamentals.company.facts.${key}`)}
              </dt>
              <dd className="text-pretty tabular-nums">{value}</dd>
            </div>
          )
        )}
      </dl>
    </div>
  );
}

export function CompanyOfficers({
  officers,
}: {
  officers: readonly Officer[];
}) {
  return (
    <ul className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-1.5 text-sm">
      {officers.map(({ name, title }) => (
        <li
          key={`${name}:${title}`}
          className="col-span-2 grid grid-cols-subgrid">
          <span className="max-w-56 font-medium text-pretty">{name}</span>
          <span className="text-pretty text-muted">{title}</span>
        </li>
      ))}
    </ul>
  );
}
