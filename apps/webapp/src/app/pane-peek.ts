import { useEffect } from "react";

import { useRouter } from "@tanstack/react-router";
import { create } from "zustand";

import type { Pane } from "./layout-store.ts";
import { canDock, useLayoutStore } from "./layout-store.ts";

/** How long the pointer rests on a closed pane's edge or toggle before the pane shows over the page. */
const PEEK_DELAY = 90;

/** How long a pane shown over the page stays once the pointer leaves it, so passing beside it keeps it. */
const LEAVE_GRACE = 240;

interface PeekState {
  /** The closed pane shown over the page, held in no storage. */
  pane: Pane | null;
  /** On narrow views a press keeps the pane over the page until dismissed. */
  pinned: boolean;
}

interface PeekActions {
  pin: (pane: Pane) => void;
  /** Shows a closed pane over the page after `PEEK_DELAY`, unless the pointer leaves first. */
  peek: (pane: Pane) => void;
  /** Hides the pane shown after a grace, or cancels one about to show. */
  leave: () => void;
  /** Keeps the pane shown, cancelling a hide under way. */
  stay: () => void;
  dismiss: () => void;
}

let showing: ReturnType<typeof setTimeout> | undefined;

let hiding: ReturnType<typeof setTimeout> | undefined;

export const usePeekStore = create<PeekState & PeekActions>()((set, get) => ({
  pane: null,
  pinned: false,
  pin: (pane) => {
    clearTimeout(showing);
    get().stay();
    set({ pane, pinned: true });
  },
  peek: (pane) => {
    if (get().pinned) return;

    clearTimeout(hiding);
    hiding = undefined;
    clearTimeout(showing);

    if (get().pane !== pane)
      showing = setTimeout(() => set({ pane }), PEEK_DELAY);
  },
  leave: () => {
    clearTimeout(showing);

    if (get().pinned || get().pane === null || hiding !== undefined) return;

    hiding = setTimeout(() => {
      hiding = undefined;
      set({ pane: null, pinned: false });
    }, LEAVE_GRACE);
  },
  stay: () => {
    clearTimeout(hiding);
    hiding = undefined;
  },
  dismiss: () => {
    clearTimeout(showing);
    clearTimeout(hiding);
    hiding = undefined;
    set({ pane: null, pinned: false });
  },
}));

/** An explicit request opens a pane even when there is only room to float it. */
export function showPane(pane: Pane) {
  const layout = useLayoutStore.getState();

  if (canDock(pane, layout.panes, window.innerWidth)) {
    usePeekStore.getState().dismiss();
    layout.show(pane);
  } else usePeekStore.getState().pin(pane);
}

export function togglePane(pane: Pane) {
  const layout = useLayoutStore.getState();
  const peek = usePeekStore.getState();

  if (canDock(pane, layout.panes, window.innerWidth)) {
    peek.dismiss();
    layout.toggle(pane);
  } else if (peek.pinned && peek.pane === pane) peek.dismiss();
  else peek.pin(pane);
}

// Whether the pointer last moved onto the pane shown, or onto what it opened, such as a menu.
let pointerInside = false;

// Whether focus is in the pane shown, or in what it opened.
let focusInside = false;

// Focus keeps the pane only while it is typed into or moved by keyboard, so a click on a row
// leaves it to the pointer.
function focusHolds() {
  const active = document.activeElement;

  return (
    focusInside &&
    active instanceof HTMLElement &&
    (active.matches(":focus-visible") ||
      active.matches("input, textarea") ||
      active.isContentEditable)
  );
}

function settle() {
  const { pane, stay, leave } = usePeekStore.getState();

  if (pane === null) return;

  if (pointerInside || focusHolds()) stay();
  else leave();
}

/**
 * The handlers of a closed pane's content. React passes them events from the menus and
 * dialogs it opens too, since those are its children, so using one keeps the pane shown.
 */
export const peekSurface = {
  onPointerOver: () => {
    pointerInside = true;
  },
  onFocus: () => {
    focusInside = true;
  },
  // Focus moving within fires its focus right after, so the check waits for it.
  onBlur: () => {
    focusInside = false;
    setTimeout(settle);
  },
};

/**
 * Follows the pointer while a pane shows over the page: every element it moves onto first
 * counts as outside, then as inside where the pane's handlers claim it or it lies in the pane's
 * edge or toggle, which carry `data-peek` with the pane's name. A press outside, or Escape that
 * nothing else took, hides the pane at once, as either closes a menu.
 */
export function useFollowPeek(docked: Record<Pane, boolean>) {
  const pane = usePeekStore((state) => state.pane);
  const pinned = usePeekStore((state) => state.pinned);
  const router = useRouter();
  const open = pane !== null && docked[pane];

  useEffect(() => {
    if (open) usePeekStore.getState().dismiss();
  }, [open]);

  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", () => {
        usePeekStore.getState().dismiss();
      }),
    [router]
  );

  useEffect(() => {
    if (pane === null) return;

    // The first move after a keyboard toggle establishes where the pointer is.
    pointerInside = true;
    focusInside = false;

    const before = () => {
      pointerInside = false;
    };

    const after = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest(`[data-peek="${pane}"]`)
      ) {
        pointerInside = true;
      }

      settle();
    };

    // Opening a select on pointerdown can redirect its click to the body. Use the original
    // press to decide what was outside, keeping the backdrop through the synthesized touch click.
    let startedOutside = false;

    const press = () => {
      startedOutside = !pointerInside;

      if (startedOutside && !pinned) usePeekStore.getState().dismiss();
    };

    const click = () => {
      if (startedOutside) usePeekStore.getState().dismiss();
      startedOutside = false;
    };

    // A menu that handles Escape stops it before it bubbles here.
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        usePeekStore.getState().dismiss();
      }
    };

    // Capture runs before React hands the event to the pane, and bubbling after.
    document.addEventListener("pointerover", before, true);
    document.addEventListener("pointerover", after);
    document.addEventListener("pointerdown", press, true);

    if (pinned) document.addEventListener("click", click, true);

    document.addEventListener("keydown", escape);

    return () => {
      document.removeEventListener("pointerover", before, true);
      document.removeEventListener("pointerover", after);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("click", click, true);
      document.removeEventListener("keydown", escape);
    };
  }, [pane, pinned]);
}
