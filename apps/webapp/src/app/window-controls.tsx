import { Button, Kbd, Tooltip, cn } from "@heroui/react";
import {
  ArrowLeft01Icon,
  SidebarLeft01Icon,
  SidebarLeftIcon,
  SidebarRight01Icon,
  SidebarRightIcon,
} from "@hugeicons/core-free-icons";
import { useFormatForDisplay } from "@tanstack/react-hotkeys";
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Icon } from "../components/icon.tsx";
import { SplitterEdge } from "../components/pane-splitter.tsx";
import { ListingSearchButton } from "../modules/market/listing-search.tsx";

import {
  BACK_HOTKEYS,
  PANE_HOTKEY,
  SEARCH_HOTKEY,
  toggleAtOnce,
} from "./hotkeys.ts";
import {
  PANE_EDGE,
  Pane,
  paneId,
  useCanDock,
  useLayoutStore,
} from "./layout-store.ts";
import { togglePane, usePeekStore } from "./pane-peek.ts";
import { useHeldPane, useSettingsOpen } from "./settings-open.ts";

// The window with the pane at each edge, drawn differently while the pane is open.
const PANE_ICON = {
  [SplitterEdge.Start]: { closed: SidebarLeftIcon, open: SidebarLeft01Icon },
  [SplitterEdge.End]: { closed: SidebarRightIcon, open: SidebarRight01Icon },
};

/** Opens or closes a side pane; resting on the toggle of a closed one shows it over the page. */
function PaneToggle({ pane }: { pane: Pane }) {
  const { t } = useTranslation();
  const held = useHeldPane() === pane;
  const fits = useCanDock(pane);
  const docked = useLayoutStore((state) => state.panes[pane].open) && fits;
  const pinned = usePeekStore((state) => state.pane === pane && state.pinned);
  const open = docked || held || pinned;
  const peeking = usePeekStore((state) => state.pane === pane) && !open;
  const peek = usePeekStore((state) => state.peek);
  const leave = usePeekStore((state) => state.leave);
  const formatForDisplay = useFormatForDisplay();

  const label = t(peeking && fits ? "workspace.pin" : "workspace.toggle", {
    pane: t(`workspace.${pane}`),
  });

  return (
    <Tooltip>
      <Button
        isIconOnly
        size="sm"
        variant="ghost"
        aria-label={label}
        aria-expanded={open}
        aria-controls={paneId(pane)}
        isDisabled={held}
        data-peek={pane}
        onHoverStart={() => {
          if (!open) peek(pane);
        }}
        onHoverEnd={leave}
        // A pane shown over the page snaps into place rather than sliding in from the edge.
        onPress={() =>
          peeking ? toggleAtOnce(() => togglePane(pane)) : togglePane(pane)
        }>
        <Icon icon={PANE_ICON[PANE_EDGE[pane]][open ? "open" : "closed"]} />
      </Button>
      <Tooltip.Content className="flex items-center gap-2">
        {label}
        <Kbd>
          <Kbd.Content>{formatForDisplay(PANE_HOTKEY[pane])}</Kbd.Content>
        </Kbd>
      </Tooltip.Content>
    </Tooltip>
  );
}

/**
 * Goes back a page; switching a chart's interval or a settings section is not a page. Settings
 * opened with no page behind it, as when the window opens on it, leaves to the overview, since
 * this is the way out of settings.
 */
function BackButton() {
  const { t } = useTranslation();
  const { history } = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const settings = useSettingsOpen();
  const formatForDisplay = useFormatForDisplay();

  return (
    <Tooltip>
      <Button
        isIconOnly
        size="sm"
        variant="ghost"
        aria-label={t("nav.back")}
        isDisabled={!canGoBack && !settings}
        onPress={() =>
          canGoBack ? history.back() : void navigate({ to: "/" })
        }>
        <Icon icon={ArrowLeft01Icon} />
      </Button>
      <Tooltip.Content className="flex items-center gap-2">
        {t("nav.back")}
        <Kbd>
          <Kbd.Content>{formatForDisplay(BACK_HOTKEYS[0])}</Kbd.Content>
        </Kbd>
      </Tooltip.Content>
    </Tooltip>
  );
}

export function WindowControls({ sidebar }: { sidebar: boolean }) {
  return (
    <header className="relative z-40 col-span-full grid grid-cols-subgrid items-center app-drag ground">
      <div className="absolute left-(--window-start) flex items-center gap-1 ps-2">
        <PaneToggle pane={Pane.Symbols} />
        <BackButton />
      </div>
      <div
        className={cn(
          "col-start-2 col-end-4 me-[calc(var(--window-end)+3rem)] min-w-0",
          !sidebar && "ms-[calc(var(--window-start)+5rem)]"
        )}>
        <ListingSearchButton hotkey={SEARCH_HOTKEY} />
      </div>
      <div className="absolute right-(--window-end) flex items-center pe-2">
        <PaneToggle pane={Pane.Agent} />
      </div>
    </header>
  );
}
