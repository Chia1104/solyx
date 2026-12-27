import { Settings01Icon } from "@hugeicons/core-free-icons";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Icon } from "../components/icon.tsx";
import { PANE_LINK, PANE_LINK_ICON } from "../components/pane-link.ts";

import { inWindow } from "./device.ts";

export function SymbolsPaneFoot() {
  const { t } = useTranslation();

  if (!inWindow) return null;

  return (
    <footer className="shrink-0 py-2">
      <Link to="/settings" className={PANE_LINK}>
        <Icon icon={Settings01Icon} className={PANE_LINK_ICON} />
        {t("nav.settings")}
      </Link>
    </footer>
  );
}
