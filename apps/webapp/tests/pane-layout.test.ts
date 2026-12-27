import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  MAIN_MIN_WIDTH,
  Pane,
  canDock,
  useLayoutStore,
} from "../src/app/layout-store.ts";
import { showPane, togglePane, usePeekStore } from "../src/app/pane-peek.ts";

afterEach(() => {
  usePeekStore.getState().dismiss();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the main view keeps its minimum width as resized columns stop fitting", () => {
  const panes = {
    symbols: { width: 272, open: true },
    agent: { width: 410, open: true },
  };

  const two = MAIN_MIN_WIDTH + panes.symbols.width;
  const three = two + panes.agent.width;

  expect(canDock(Pane.Agent, panes, three)).toBe(true);
  expect(canDock(Pane.Agent, panes, three - 1)).toBe(false);
  expect(canDock(Pane.Symbols, panes, two)).toBe(true);
  expect(canDock(Pane.Symbols, panes, two - 1)).toBe(false);
});

test("a narrow view keeps the requested pane through hover and does not change the desktop layout", () => {
  vi.stubGlobal("window", { innerWidth: 390 });
  vi.useFakeTimers();

  const saved = useLayoutStore.getState().panes;
  const { peek, leave } = usePeekStore.getState();

  peek(Pane.Symbols);
  showPane(Pane.Agent);
  leave();
  peek(Pane.Symbols);
  vi.runAllTimers();

  expect(usePeekStore.getState()).toMatchObject({
    pane: Pane.Agent,
    pinned: true,
  });

  togglePane(Pane.Symbols);
  expect(usePeekStore.getState().pane).toBe(Pane.Symbols);

  togglePane(Pane.Symbols);
  expect(usePeekStore.getState().pane).toBeNull();
  expect(useLayoutStore.getState().panes).toBe(saved);
});
