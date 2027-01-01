import { Button, Chip, Disclosure } from "@heroui/react";
import { partition } from "es-toolkit";
import { useTranslation } from "react-i18next";

import type { Forecast, ForecastRecord } from "@solyx/core/forecast";

import { Section } from "../../components/section.tsx";
import { numberFormats } from "../market/number-formats.ts";

import { CalibrationChart } from "./calibration-chart.tsx";
import { ForecastBody } from "./forecast-card.tsx";
import { ForecastStrip } from "./forecast-strip.tsx";

function RecordLine({ record }: { record: ForecastRecord }) {
  const { t, i18n } = useTranslation();

  const { indicator, signedAmount, percentChange } = numberFormats(
    i18n.language
  );

  const skill = record.skill?.skill ?? null;

  if (record.brier === null) {
    return t("research.forecasts.record-open", { count: record.forecasts });
  }

  return (
    <>
      {t("research.forecasts.record", {
        count: record.forecasts,
        settled: record.settled,
        brier: indicator.format(record.brier),
      })}
      {skill === null
        ? null
        : ` · ${t("research.forecasts.skill", { skill: percentChange.format(skill) })}`}
      {record.meanR === null
        ? null
        : ` · ${t("research.forecasts.mean-r", { r: signedAmount.format(record.meanR) })}`}
      {record.motions
        ? ` · ${t("research.forecasts.motions", {
            held: record.motions.held,
            calls: record.motions.calls,
            expected: indicator.format(record.motions.expected),
          })}`
        : null}
      {record.evidence
        ? ` · ${t("research.forecasts.evidence", {
            held: record.evidence.held,
            calls: record.evidence.calls,
            expected: indicator.format(record.evidence.expected),
          })}`
        : null}
    </>
  );
}

/** A forecast in full, with why it was made and the revision of the report it was made under. */
function ForecastEntry({
  forecast,
  onRevision,
}: {
  forecast: Forecast;
  onRevision: (revision: number) => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-1.5">
      <ForecastBody forecast={forecast} />
      <p className="text-xs text-muted">{forecast.rationale}</p>
      <Button
        size="sm"
        variant="tertiary"
        className="self-start"
        onPress={() => onRevision(forecast.reportRevision)}>
        {t("research.forecasts.under", { revision: forecast.reportRevision })}
      </Button>
    </div>
  );
}

/** A settled forecast on a line: when it was made, which way, and what it gave the band that held. */
function SettledForecast({
  forecast,
  onRevision,
}: {
  forecast: Forecast;
  onRevision: (revision: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const { percent } = numberFormats(i18n.language);
  const { outcome, scenarios, anchor, direction } = forecast;
  const held = outcome ? scenarios[outcome.scenario] : undefined;

  return (
    <Disclosure>
      <Disclosure.Heading>
        <Disclosure.Trigger className="flex w-full items-center gap-3 py-2 text-left text-sm">
          <span className="shrink-0 text-xs text-muted tabular-nums">
            {anchor.date}
          </span>
          <Chip size="sm" className="shrink-0">
            {t(`research.direction.${direction}`)}
          </Chip>
          {held ? (
            <span className="min-w-0 truncate">
              {t("research.forecasts.held", {
                label: held.label,
                given: percent.format(held.probability / 100),
              })}
            </span>
          ) : null}
          <Disclosure.Indicator className="ml-auto shrink-0" />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <div className="pb-3">
          <ForecastEntry forecast={forecast} onRevision={onRevision} />
        </div>
      </Disclosure.Content>
    </Disclosure>
  );
}

/** A listing's forecasts: those still open, then how the settled ones came out, newest first. */
export function ForecastList({
  forecasts,
  record,
  onRevision,
}: {
  /** Oldest first. */
  forecasts: readonly Forecast[];
  record: ForecastRecord;
  /** Opens the report as the revision a forecast was made under kept it. */
  onRevision: (revision: number) => void;
}) {
  const { t } = useTranslation();

  const [settled, open] = partition(
    forecasts.toReversed(),
    ({ outcome }) => outcome !== null
  );

  if (forecasts.length === 0) {
    return (
      <Section title={t("research.forecasts.title")}>
        <p className="text-sm text-muted">{t("research.forecasts.none")}</p>
      </Section>
    );
  }

  return (
    <>
      {open.length > 0 ? (
        <Section title={t("research.forecasts.open")}>
          {open.map((forecast) => (
            <ForecastEntry
              key={forecast.id}
              forecast={forecast}
              onRevision={onRevision}
            />
          ))}
        </Section>
      ) : null}
      <Section
        title={t("research.forecasts.settled")}
        description={<RecordLine record={record} />}>
        {settled.length > 0 ? (
          <>
            <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
              <div className="min-w-0 flex-[1_1_16rem] empty:hidden">
                <ForecastStrip forecasts={forecasts} />
              </div>
              <CalibrationChart buckets={record.calibration} />
            </div>
            <ul className="flex flex-col">
              {settled.map((forecast) => (
                <li key={forecast.id}>
                  <SettledForecast
                    forecast={forecast}
                    onRevision={onRevision}
                  />
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </Section>
    </>
  );
}
