import { createContext, use, useEffect, useRef } from "react";

import { create } from "zustand";

import { highlight } from "./highlight.ts";

interface Sought {
  /** The page or part of one it is on, as `SoughtPlaceContext` names it. */
  place: string;
  name: string;
}

interface SoughtStore {
  /** What is to be shown, until it has been; `null` for nothing. */
  sought: Sought | null;
  seek: (sought: Sought | null) => void;
}

/** What a search sent the user to, which a page often shows only once its data is read. */
export const useSoughtStore = create<SoughtStore>()((set) => ({
  sought: null,
  seek: (sought) => set({ sought }),
}));

/**
 * Where what it holds is, so a page about to close never takes what is sought on the next by the
 * same name. Nothing outside one is ever sought.
 */
export const SoughtPlaceContext = createContext<string | null>(null);

/** Opens what folds away the rows within it. */
export const UnfoldContext = createContext<(() => void) | null>(null);

/**
 * Brings the element it is given to into view, marked and focused, once a search seeks `name`;
 * `onSought` first opens what it stands for.
 */
export function useSought<Sought extends HTMLElement>(
  name: string | undefined,
  onSought?: () => void
) {
  const element = useRef<Sought>(null);
  const place = use(SoughtPlaceContext);
  const unfold = use(UnfoldContext);

  const isSought = useSoughtStore(
    ({ sought }) =>
      sought !== null && sought.place === place && sought.name === name
  );

  useEffect(() => {
    // Of two things of one name on a page, the first shown takes it.
    if (!isSought || useSoughtStore.getState().sought === null) return;

    useSoughtStore.getState().seek(null);
    unfold?.();
    onSought?.();

    // What unfolded is laid out a frame later.
    requestAnimationFrame(() => {
      element.current?.scrollIntoView({ block: "center" });
      element.current?.focus({ preventScroll: true });
      highlight(element.current, "var(--accent)");
    });
  }, [isSought, name, unfold, onSought]);

  return element;
}
