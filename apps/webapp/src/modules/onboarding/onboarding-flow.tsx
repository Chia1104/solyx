import type { ReactNode } from "react";

import { Button, cn } from "@heroui/react";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ColumnHeader } from "../../components/column-header.tsx";
import { Icon } from "../../components/icon.tsx";
import { PageColumn } from "../../components/page.tsx";

import {
  ONBOARDING_STEPS,
  OPTIONAL_STEPS,
  OnboardingStep,
} from "./onboarding-step.ts";
import { useOnboardingStore } from "./onboarding-store.ts";

/** Which steps are set up, told apart from those only passed; each opens its step. */
function OnboardingProgress({
  current,
  complete,
  onOpen,
}: {
  current: OnboardingStep;
  complete: Record<OnboardingStep, boolean>;
  onOpen: (step: OnboardingStep) => void;
}) {
  const { t } = useTranslation();
  const currentIndex = ONBOARDING_STEPS.indexOf(current);

  return (
    <ol className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {ONBOARDING_STEPS.map((step, index) => {
        const isCurrent = step === current;
        const passed = index < currentIndex;

        const done =
          complete[step] && !isCurrent && step !== OnboardingStep.Done;

        return (
          <li key={step} aria-current={isCurrent ? "step" : undefined}>
            <Button
              size="sm"
              variant="ghost"
              className={cn(
                "-mx-2 gap-2 px-2 font-normal",
                isCurrent ? "font-medium text-foreground" : "text-muted"
              )}
              onPress={() => onOpen(step)}>
              <span
                aria-hidden
                className={cn(
                  "flex size-5 items-center justify-center rounded-full border text-xs tabular-nums",
                  isCurrent
                    ? "border-accent text-accent"
                    : done
                      ? "border-accent bg-accent text-accent-foreground"
                      : "border-border",
                  passed && !done && "border-dashed border-muted"
                )}>
                {done ? (
                  <Icon icon={Tick02Icon} className="size-3" />
                ) : (
                  index + 1
                )}
              </span>
              {t(`onboarding.steps.${step}`)}
              {done || passed ? (
                <span className="sr-only">
                  {t(done ? "onboarding.done.ready" : "onboarding.passed")}
                </span>
              ) : null}
            </Button>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * First-run setup in a window of its own: progress above the step, and one way forward below it,
 * which stays in view. A step that is not complete is passed rather than finished.
 */
export function OnboardingFlow({
  step,
  title,
  complete,
  children,
}: {
  step: OnboardingStep;
  title: string;
  /** The steps with nothing left to set up; those of preferences alone always are. */
  complete: Record<OnboardingStep, boolean>;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const finish = useOnboardingStore((state) => state.finish);

  const index = ONBOARDING_STEPS.indexOf(step);
  const previous = index > 0 ? ONBOARDING_STEPS.at(index - 1) : undefined;
  const next = ONBOARDING_STEPS.at(index + 1);

  const forward = !next
    ? "onboarding.finish"
    : !complete[step]
      ? "onboarding.later"
      : step === OnboardingStep.Welcome
        ? "onboarding.start"
        : "onboarding.next";

  // Setup is one entry of the history, which leaving replaces, so Back never returns to it.
  const go = (target: OnboardingStep) =>
    void navigate({
      to: "/onboarding",
      search: { step: target },
      replace: true,
    });

  const leave = () => {
    finish();
    void navigate({ to: "/", replace: true });
  };

  return (
    // One column, at both ends of the window, keeping its header clear of the window's controls.
    <div className="flex h-dvh flex-col overflow-hidden bg-surface text-sm">
      <ColumnHeader className="ms-(--window-start) me-(--window-end) px-5 app-drag">
        <span className="text-sm font-semibold">Solyx</span>
        <span className="text-sm text-muted">{t("onboarding.title")}</span>
        <Button size="sm" variant="ghost" className="ml-auto" onPress={leave}>
          {t("onboarding.skip")}
        </Button>
      </ColumnHeader>
      <div className="flex min-h-0 flex-1">
        <div className="@container/main min-w-0 flex-1 overflow-y-auto p-2">
          <PageColumn className="mx-auto max-w-3xl">
            <div className="px-5 py-3">
              <OnboardingProgress
                current={step}
                complete={complete}
                onOpen={go}
              />
            </div>
            <h1 className="flex items-baseline gap-2 px-5 pt-3 text-lg font-semibold">
              {title}
              {OPTIONAL_STEPS.includes(step) ? (
                <span className="text-xs font-normal text-muted">
                  {t("onboarding.optional")}
                </span>
              ) : null}
            </h1>
            {children}
          </PageColumn>
        </div>
      </div>
      <footer className="shrink-0 border-t border-separator px-2">
        <PageColumn className="mx-auto max-w-3xl flex-row items-center gap-2 px-5 py-3">
          {previous ? (
            <Button variant="tertiary" onPress={() => go(previous)}>
              {t("onboarding.back")}
            </Button>
          ) : null}
          <Button
            className="ml-auto"
            variant={complete[step] ? "primary" : "secondary"}
            onPress={() => (next ? go(next) : leave())}>
            {t(forward)}
          </Button>
        </PageColumn>
      </footer>
    </div>
  );
}
