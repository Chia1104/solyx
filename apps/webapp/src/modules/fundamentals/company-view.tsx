import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { REVENUE_MIX_MARKETS } from "@solyx/core/company";
import type { SymbolRef } from "@solyx/core/market";

import { Loaded } from "../../components/loaded.tsx";
import { PageColumn } from "../../components/page.tsx";
import { Section } from "../../components/section.tsx";
import { ListingRotation } from "../market/listing-rotation.tsx";

import { CompanyOfficers, CompanyProfile } from "./company-profile.tsx";
import { CompanySources } from "./company-sources.tsx";
import {
  companyProfileQuery,
  industryQuery,
  revenueMixQuery,
} from "./fundamentals-query.ts";
import { IndustryPeers, IndustryRanks } from "./industry-ranks.tsx";
import { IndustrySession } from "./industry-session.tsx";
import { RevenueMix } from "./revenue-mix.tsx";

function ProfileSections({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const query = useQuery(companyProfileQuery(symbol));

  return (
    <>
      <Section title={t("fundamentals.company.profile")}>
        <Loaded query={query}>
          {(profile) => profile && <CompanyProfile profile={profile} />}
        </Loaded>
      </Section>
      {query.data && query.data.officers.length > 0 ? (
        <Section title={t("fundamentals.company.officers")}>
          <CompanyOfficers officers={query.data.officers} />
        </Section>
      ) : null}
    </>
  );
}

function RevenueSection({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const query = useQuery(revenueMixQuery(symbol));

  return (
    <Section
      title={t("fundamentals.mix.title")}
      description={t("fundamentals.mix.description")}>
      <Loaded query={query}>
        {(mix) =>
          mix ? (
            <RevenueMix mix={mix} />
          ) : (
            <p className="text-sm text-muted">{t("fundamentals.mix.empty")}</p>
          )
        }
      </Loaded>
    </Section>
  );
}

function IndustrySections({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const query = useQuery(industryQuery(symbol));

  if (query.data === null) return null;

  const { market } = symbol;

  return (
    <>
      <Section
        title={t("fundamentals.industry.title")}
        description={
          query.data
            ? t(`fundamentals.industry.classed.${market}`, {
                industry: query.data.industry,
                count: query.data.companies,
              })
            : undefined
        }>
        <Loaded query={query}>
          {(standing) => standing && <IndustryRanks standing={standing} />}
        </Loaded>
      </Section>
      {query.data?.session ? (
        <Section title={t("fundamentals.industry.session")}>
          <IndustrySession market={market} session={query.data.session} />
        </Section>
      ) : null}
      {query.data && query.data.peers.length > 0 ? (
        <Section title={t("fundamentals.industry.largest")}>
          <IndustryPeers symbol={symbol} peers={query.data.peers} />
        </Section>
      ) : null}
    </>
  );
}

/** What a company is: its business, what its revenue comes from, its place in its industry, where each part came from, and where it stands against its market and sector. A listing on record as no company, as a fund, is told so. */
export function CompanyView({ symbol }: { symbol: SymbolRef }) {
  const { t } = useTranslation();
  const profile = useQuery(companyProfileQuery(symbol));

  return (
    <div data-page-body className="min-h-0 flex-1 overflow-y-auto">
      <PageColumn>
        {profile.data === null ? (
          <Section title={t("fundamentals.company.profile")}>
            <p className="text-sm text-muted">
              {t("fundamentals.company.none")}
            </p>
          </Section>
        ) : (
          <>
            <ProfileSections symbol={symbol} />
            {REVENUE_MIX_MARKETS.has(symbol.market) ? (
              <RevenueSection symbol={symbol} />
            ) : null}
            <IndustrySections symbol={symbol} />
            <CompanySources symbol={symbol} />
          </>
        )}
        {/* A fund is no company but stands against its market all the same. */}
        <div className="p-5 @max-[30rem]/main:p-4">
          <ListingRotation symbol={symbol} />
        </div>
      </PageColumn>
    </div>
  );
}
