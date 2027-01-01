import { useState } from "react";
import type { ReactNode } from "react";

import { ToggleButton } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { SettingsSection } from "@solyx/api/settings-section";
import { BENCHMARK, exchangeDate } from "@solyx/core/market";
import type { Market } from "@solyx/core/market";
import { ReportSection } from "@solyx/core/report";
import type {
  Argument,
  Audited,
  ClaimSupport,
  Report,
  ReportEvent,
} from "@solyx/core/report";
import { FALSIFIER_FLOORS, WatchGap } from "@solyx/core/research";
import type {
  Coverage,
  FalsifierCheck,
  FalsifierWatch,
} from "@solyx/core/research";

import { useClock } from "../../app/clock.ts";
import { Figure } from "../../components/figure.tsx";
import { Section } from "../../components/section.tsx";
import { timedDay } from "../calendar/upcoming-events.tsx";
import { numberFormats } from "../market/number-formats.ts";
import { useDirectionColors } from "../market/price-colors.ts";
import { directionOf } from "../market/quote-figures.tsx";
import { PublishedTime } from "../news/news-list.tsx";
import { useDecisionsReady } from "../settings/settings-query.ts";

import { ValuationRange } from "./valuation-range.tsx";

/** How a decisions model read a fact against its quote; an unread one says so only while one is set up. */
function QuoteReading({ support }: { support: ClaimSupport | null }) {
  const { t, i18n } = useTranslation();
  const { percent } = numberFormats(i18n.language);
  const audited = useDecisionsReady();

  return support || audited ? (
    <span className="text-xs text-muted tabular-nums">
      {support
        ? t("research.report.quote-read", {
            share: percent.format(support.supported),
            model: support.model,
          })
        : t("research.report.quote-unread")}
    </span>
  ) : null;
}

/** The source's own words for a fact, and how the fact was read against them. */
function Evidence({
  source,
  quote,
  support,
}: {
  source: string;
  quote: string;
  support: ClaimSupport | null;
}) {
  return (
    <>
      <span className="text-xs break-words text-muted">
        {source} — “{quote}”
      </span>
      <QuoteReading support={support} />
    </>
  );
}

/** Each point over the fact it rests on, with the fact's source once asked for. */
function Claims({
  title,
  claims,
  sourced,
}: {
  title: string;
  claims: Audited<Argument>[];
  sourced: boolean;
}) {
  return claims.length === 0 ? null : (
    <section className="flex flex-col gap-2">
      <h3 className="text-xs font-medium text-muted">{title}</h3>
      <ul className="flex flex-col gap-3">
        {claims.map((claim) => (
          <li key={claim.text} className="flex flex-col gap-0.5">
            <span>{claim.point}</span>
            <span className="text-[0.8125rem] leading-5 text-muted">
              {claim.text}
            </span>
            {sourced ? <Evidence {...claim} /> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A falsifier, over the news a decisions model read as stating that it happened. */
function Falsifier({
  falsifier,
  market,
  signals,
}: {
  falsifier: string;
  market: Market;
  signals: FalsifierCheck[];
}) {
  const { t, i18n } = useTranslation();
  const { percent } = numberFormats(i18n.language);

  return (
    <li>
      <span>{falsifier}</span>
      {signals.map(({ source, item, support }) => (
        <span
          key={`${source}:${item.id}`}
          className="mt-1 block rounded-sm border border-separator px-2 py-1 text-xs text-muted">
          {t("research.report.falsifier-stated", {
            share: percent.format(support.supported),
          })}{" "}
          {item.url ? (
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="text-foreground hover:underline">
              {item.title}
            </a>
          ) : (
            <span className="text-foreground">{item.title}</span>
          )}{" "}
          <span className="tabular-nums">
            · {item.site} ·{" "}
            <PublishedTime market={market} published={item.published} />
          </span>
        </span>
      ))}
    </li>
  );
}

/** The settings section where a gap is closed. */
const GAP_SECTION: Record<WatchGap, SettingsSection> = {
  [WatchGap.NoLocalEmbedder]: SettingsSection.Embeddings,
  [WatchGap.Unmeasured]: SettingsSection.Embeddings,
  [WatchGap.NoAuditor]: SettingsSection.Decisions,
};

/** Whether the news is read against the falsifiers, so a quiet report is not taken for an unread one. */
function WatchStatus({
  watch: { gaps, pass },
  quiet,
}: {
  watch: FalsifierWatch;
  /** No item has read as stating a falsifier. */
  quiet: boolean;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  const [gap] = gaps;

  if (gap !== undefined) {
    return (
      <p className="rounded-sm border border-separator px-3 py-2 text-xs text-muted">
        {[
          t("research.watch.off"),
          ...gaps.map((each) =>
            t(`research.watch.gaps.${each}`, {
              models: [...FALSIFIER_FLOORS.keys()].join(", "),
            })
          ),
        ].join(" ")}{" "}
        <Link
          to="/settings"
          search={{ section: GAP_SECTION[gap] }}
          className="text-foreground underline">
          {t("research.watch.settings")}
        </Link>
      </p>
    );
  }

  let status = t("research.watch.pending");

  if (pass?.failure != null) {
    status = t("research.watch.failed", {
      time: clock.time(pass.at),
      failure: pass.failure,
    });
  } else if (pass) {
    status = [
      t("research.watch.read", {
        count: pass.items,
        time: clock.time(pass.at),
      }),
      ...(quiet ? [t("research.watch.quiet")] : []),
      ...(pass.unread > 0
        ? [t("research.watch.unread", { count: pass.unread })]
        : []),
    ].join(" ");
  }

  return <p className="text-xs text-muted tabular-nums">{status}</p>;
}

const eventKey = ({ date, label }: ReportEvent) => `${date}:${label}`;

/** The dates a report holds; one whose day has passed waits for the revision that says what came of it. */
function Events({
  events,
  passed,
  sourced,
}: {
  events: Audited<ReportEvent>[];
  passed: readonly ReportEvent[];
  sourced: boolean;
}) {
  const { t } = useTranslation();
  const behind = new Set(passed.map(eventKey));

  return (
    <ul className="flex flex-col gap-2 text-sm">
      {events.map((event) => (
        <li key={eventKey(event)} className="flex flex-col gap-0.5">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="shrink-0 text-muted tabular-nums">
              {timedDay(t, event.date, event.timing)}
            </span>
            <span>{event.label}</span>
            {behind.has(eventKey(event)) ? (
              <span className="text-xs text-warning">
                {t("research.report.event-passed")}
              </span>
            ) : null}
          </span>
          {sourced ? <Evidence {...event} /> : null}
        </li>
      ))}
    </ul>
  );
}

/** The report's prose, each part told from the ones its revision carried over from an earlier day. */
function Prose({ report }: { report: Report }) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-5">
      {Object.values(ReportSection).map((section) => {
        const part = report.sections[section];

        return part ? (
          <section key={section} className="flex flex-col gap-1.5">
            <h3 className="flex items-baseline gap-2 text-xs font-medium">
              {t(`research.sections.${section}`)}
              <span className="font-normal text-muted tabular-nums">
                {part.revisedAt === report.revisedAt
                  ? t("research.report.updated")
                  : t("research.report.carried", {
                      date: exchangeDate(
                        report.symbol.market,
                        new Date(part.revisedAt)
                      ),
                    })}
              </span>
            </h3>
            <p className="max-w-prose text-sm whitespace-pre-wrap">
              {part.text}
            </p>
          </section>
        ) : null;
      })}
    </div>
  );
}

/** What is known of the report in force alone. */
type Standing = Pick<
  Coverage,
  "newerFinancials" | "passedEvents" | "signals" | "watch" | "stances"
>;

/** How long the stance in force has stood, and what the listing and its index did meanwhile. */
function StanceSince({
  market,
  stances,
}: {
  market: Market;
  stances: Coverage["stances"];
}) {
  const { t, i18n } = useTranslation();
  const { percentChange } = numberFormats(i18n.language);
  const direction = useDirectionColors(market);
  const standing = stances.findLast(({ until }) => until === null);

  return standing ? (
    <>
      <Figure
        label={t("research.report.since", {
          date: standing.from,
          count: standing.sessions,
        })}
        className={directionOf(direction, standing.change)?.text}>
        {percentChange.format(standing.change)}
      </Figure>
      <Figure
        label={t("research.report.meanwhile", {
          index: BENCHMARK[market].totalReturn,
        })}
        className="text-muted">
        {percentChange.format(standing.benchmark)}
      </Figure>
    </>
  ) : null;
}

interface ReportProps {
  report: Report;
  standing?: Standing;
  /** What the user can do about the report, at the end of its first row. */
  action?: ReactNode;
}

/** Where a report stands: its stance and what came of it, its thesis and fair range, and whether a newer quarter has overtaken it. */
function ReportHead({
  report,
  standing,
  action,
  sources,
}: ReportProps & {
  /** The switch that shows what its claims rest on. */
  sources: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const { price } = numberFormats(i18n.language);
  const { symbol, valuation } = report;
  const { market } = symbol;

  return (
    <Section aria-label={t("research.report.stance")}>
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          <Figure label={t("research.report.stance")}>
            {t(`research.stance.${report.stance}`)}
          </Figure>
          {standing ? (
            <StanceSince market={market} stances={standing.stances} />
          ) : null}
        </dl>
        {action}
      </div>
      {standing?.newerFinancials ? (
        <p className="rounded-sm border border-separator px-3 py-2 text-xs text-muted">
          {t("research.report.stale", { date: standing.newerFinancials })}
        </p>
      ) : null}
      <p className="max-w-prose text-sm leading-6">{report.thesis}</p>
      {valuation && standing ? (
        <ValuationRange
          symbol={symbol}
          range={valuation}
          label={t("research.report.valuation", {
            low: price.format(valuation.low),
            high: price.format(valuation.high),
          })}
          note={valuation.basis}
        />
      ) : null}
      {valuation && !standing ? (
        <p className="text-sm tabular-nums">
          {t("research.report.valuation", {
            low: price.format(valuation.low),
            high: price.format(valuation.high),
          })}
          <span className="text-muted"> · {valuation.basis}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted tabular-nums">
        {t("research.report.revision", {
          revision: report.revision,
          date: exchangeDate(market, new Date(report.revisedAt)),
        })}
        {sources}
      </div>
    </Section>
  );
}

/**
 * A report as one revision kept it: where it stands, what that rests on, what would change it, the
 * dates ahead and its prose. An earlier revision, which has no `standing`, is not held against
 * today's price, news or calendar.
 */
export function ReportView({ report, standing, action }: ReportProps) {
  const { t } = useTranslation();
  const [sourced, setSourced] = useState(false);
  const { falsifiers, events, drivers, risks } = report;
  const { market } = report.symbol;
  const signals = standing?.signals ?? [];

  return (
    <>
      <ReportHead
        report={report}
        standing={standing}
        action={action}
        sources={
          drivers.length + risks.length + events.length > 0 ? (
            <ToggleButton
              size="sm"
              variant="ghost"
              isSelected={sourced}
              onChange={setSourced}>
              {t("research.report.sources")}
            </ToggleButton>
          ) : null
        }
      />
      {drivers.length + risks.length > 0 ? (
        <Section title={t("research.report.arguments")}>
          <div className="grid gap-6 text-sm @min-[44rem]/main:grid-cols-2">
            <Claims
              title={t("research.report.drivers")}
              claims={drivers}
              sourced={sourced}
            />
            <Claims
              title={t("research.report.risks")}
              claims={risks}
              sourced={sourced}
            />
          </div>
        </Section>
      ) : null}
      {falsifiers.length > 0 ? (
        <Section title={t("research.report.falsifiers")}>
          <ul className="flex list-disc flex-col gap-1.5 pl-4 text-sm">
            {falsifiers.map((falsifier) => (
              <Falsifier
                key={falsifier}
                falsifier={falsifier}
                market={market}
                signals={signals.filter(
                  (signal) => signal.falsifier === falsifier
                )}
              />
            ))}
          </ul>
          {standing?.watch ? (
            <WatchStatus watch={standing.watch} quiet={signals.length === 0} />
          ) : null}
        </Section>
      ) : null}
      {events.length > 0 ? (
        <Section title={t("research.report.events")}>
          <Events
            events={events}
            passed={standing?.passedEvents ?? []}
            sourced={sourced}
          />
        </Section>
      ) : null}
      {Object.keys(report.sections).length > 0 ? (
        <Section title={t("research.report.prose")}>
          <Prose report={report} />
        </Section>
      ) : null}
    </>
  );
}
