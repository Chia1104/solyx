import { Button, Chip, Disclosure } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { uniq } from "es-toolkit";
import { useTranslation } from "react-i18next";

import { exchangeDate } from "@solyx/core/market";
import type { SymbolRef } from "@solyx/core/market";
import type {
  ReportStance,
  RevisionSummary,
  StanceSpell,
} from "@solyx/core/report";

import { Loaded } from "../../components/loaded.tsx";
import { Section } from "../../components/section.tsx";

import { ReportView } from "./report-view.tsx";
import { viewSpans } from "./research-figures.ts";
import type { ViewSpan } from "./research-figures.ts";
import {
  researchRevisionQuery,
  researchRevisionsQuery,
} from "./research-query.ts";
import { StanceHistory } from "./stance-history.tsx";

/** What a revision changed, in words, each once since a part and a section may share a name. */
function useChanges() {
  const { t } = useTranslation();

  return ({ revision, parts, sections }: RevisionSummary) => {
    if (revision === 1) return t("research.history.first");

    const changed = uniq([
      ...parts.map((part) => t(`research.history.parts.${part}`)),
      ...sections.map((section) => t(`research.sections.${section}`)),
    ]);

    return changed.length > 0
      ? changed.join(t("research.history.joiner"))
      : t("research.history.unchanged");
  };
}

/** One revision as a row that opens it. */
function RevisionRow({
  symbol,
  summary,
  from,
  onOpen,
}: {
  symbol: SymbolRef;
  summary: RevisionSummary;
  /** The stance it moved away from, where it took another; a routine update shows no stance. */
  from?: ReportStance | null;
  onOpen: (revision: number) => void;
}) {
  const { t } = useTranslation();
  const changes = useChanges();

  return (
    <Button
      variant="ghost"
      className="h-auto w-full justify-start gap-3 px-2 py-2 text-left font-normal"
      onPress={() => onOpen(summary.revision)}>
      <span className="shrink-0 text-xs text-muted tabular-nums">
        {exchangeDate(symbol.market, new Date(summary.revisedAt))}
      </span>
      {from === undefined ? null : (
        <Chip size="sm" className="shrink-0">
          {from === null
            ? t(`research.stance.${summary.stance}`)
            : t("research.history.turned", {
                from: t(`research.stance.${from}`),
                to: t(`research.stance.${summary.stance}`),
              })}
        </Chip>
      )}
      <span className="min-w-0 flex-1 truncate text-sm">
        {changes(summary)}
      </span>
      <span className="shrink-0 text-xs text-muted tabular-nums">
        {t("research.history.revision", { revision: summary.revision })}
      </span>
    </Button>
  );
}

/** A view the report took, over the routine updates made while it held it, folded until asked for. */
function SpanRows({
  symbol,
  span: { head, updates },
  before,
  onOpen,
}: {
  symbol: SymbolRef;
  span: ViewSpan;
  /** The view it took the place of. */
  before: ViewSpan | undefined;
  onOpen: (revision: number) => void;
}) {
  const { t } = useTranslation();

  const from =
    before && before.head.stance !== head.stance ? before.head.stance : null;

  return (
    <li className="flex flex-col">
      <RevisionRow symbol={symbol} summary={head} from={from} onOpen={onOpen} />
      {updates.length > 0 ? (
        <Disclosure className="ml-4 border-l border-separator pl-2">
          <Disclosure.Heading>
            <Disclosure.Trigger className="flex items-center gap-2 px-2 py-1.5 text-xs text-muted">
              {t("research.history.updates", { count: updates.length })}
              <Disclosure.Indicator />
            </Disclosure.Trigger>
          </Disclosure.Heading>
          <Disclosure.Content>
            {updates.map((summary) => (
              <RevisionRow
                key={summary.revision}
                symbol={symbol}
                summary={summary}
                onOpen={onOpen}
              />
            ))}
          </Disclosure.Content>
        </Disclosure>
      ) : null}
    </li>
  );
}

/** A revision as it was kept, with the way back to the others. */
function OpenRevision({
  symbol,
  revision,
  onClose,
}: {
  symbol: SymbolRef;
  revision: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const query = useQuery(researchRevisionQuery(symbol, revision));

  const back = (
    <Button size="sm" variant="tertiary" onPress={onClose}>
      {t("research.history.all")}
    </Button>
  );

  return (
    <Loaded query={query}>
      {(report) =>
        report ? (
          <ReportView report={report} action={back} />
        ) : (
          <Section title={t("research.history.title")}>
            <p className="text-sm text-muted">
              {t("research.history.missing", { revision })}
            </p>
            <div>{back}</div>
          </Section>
        )
      }
    </Loaded>
  );
}

/**
 * Every revision of a listing's report, those that changed its view told from routine updates, or
 * the one `revision` names.
 */
export function ReportHistory({
  symbol,
  stances,
  revision,
  onRevision,
}: {
  symbol: SymbolRef;
  stances: readonly StanceSpell[];
  revision: number | undefined;
  onRevision: (revision: number | undefined) => void;
}) {
  const { t } = useTranslation();
  const query = useQuery(researchRevisionsQuery(symbol));

  if (revision !== undefined) {
    return (
      <OpenRevision
        symbol={symbol}
        revision={revision}
        onClose={() => onRevision(undefined)}
      />
    );
  }

  return (
    <Section
      title={t("research.history.title")}
      description={t("research.history.description")}>
      <StanceHistory market={symbol.market} spells={stances} />
      <Loaded query={query}>
        {(revisions) => {
          const spans = viewSpans(revisions);

          return spans.length === 0 ? (
            <p className="text-sm text-muted">{t("research.report.none")}</p>
          ) : (
            <ol className="-mx-2 flex flex-col gap-1">
              {spans.map((span, index) => (
                <SpanRows
                  key={span.head.revision}
                  symbol={symbol}
                  span={span}
                  before={spans.at(index + 1)}
                  onOpen={onRevision}
                />
              ))}
            </ol>
          );
        }}
      </Loaded>
    </Section>
  );
}
