import {
  Book02Icon,
  Clock01Icon,
  DashboardSquare01Icon,
  StrategyIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Icon } from "../components/icon.tsx";
import { PANE_LINK, PANE_LINK_ICON } from "../components/pane-link.ts";
import { inboxQuery } from "../modules/inbox/inbox-query.ts";

import { inWindow } from "./device.ts";
import { CategoryLists } from "./symbol-categories.tsx";
import { SymbolsPaneFoot } from "./symbols-pane-foot.tsx";

/** How many things wait for the user, which the overview lists; nothing while none does. */
function WaitingCount() {
  const { t } = useTranslation();

  const { data: waiting } = useQuery({
    ...inboxQuery(),
    select: ({ proposals, approvals, reports }) =>
      proposals.length + approvals.length + reports.length,
  });

  return waiting ? (
    <span className="ml-auto text-xs text-muted tabular-nums">
      <span className="sr-only">{t("inbox.title")} </span>
      {waiting}
    </span>
  ) : null;
}

/**
 * Where the workspace goes, the overview, account, research, strategies and tasks pages, over the listings
 * the user follows and holds in the category picked, each opening its chart in the main view.
 */
export function SymbolsPane() {
  const { t } = useTranslation();

  return (
    <div className="@container/symbols flex h-full flex-col">
      <nav className="flex shrink-0 flex-col gap-0.5 pt-1">
        <Link
          to="/"
          activeOptions={{ exact: true, includeSearch: false }}
          className={PANE_LINK}>
          <Icon icon={DashboardSquare01Icon} className={PANE_LINK_ICON} />
          {t("nav.overview")}
          <WaitingCount />
        </Link>
        <Link
          to="/account"
          activeOptions={{ includeSearch: false }}
          className={PANE_LINK}>
          <Icon icon={Wallet01Icon} className={PANE_LINK_ICON} />
          {t("nav.account")}
        </Link>
        <Link
          to="/research"
          activeOptions={{ includeSearch: false }}
          className={PANE_LINK}>
          <Icon icon={Book02Icon} className={PANE_LINK_ICON} />
          {t("nav.research")}
        </Link>
        <Link
          to="/strategies"
          activeOptions={{ includeSearch: false }}
          className={PANE_LINK}>
          <Icon icon={StrategyIcon} className={PANE_LINK_ICON} />
          {t("nav.strategies")}
        </Link>
        {inWindow ? (
          <Link to="/tasks" className={PANE_LINK}>
            <Icon icon={Clock01Icon} className={PANE_LINK_ICON} />
            {t("nav.tasks")}
          </Link>
        ) : null}
      </nav>
      <CategoryLists />
      <SymbolsPaneFoot />
    </div>
  );
}
