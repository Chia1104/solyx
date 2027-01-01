import { useId } from "react";
import type { ComponentProps, ReactNode } from "react";

import { Button, cn } from "@heroui/react";
import { Tab, TabList, TabPanel, Tabs } from "react-aria-components";
import { useTranslation } from "react-i18next";

import { useSought } from "../../components/sought.ts";

import { SettingsRow } from "./settings-list.tsx";

export const TileTone = {
  /** Switched off. */
  Quiet: "quiet",
  /** In use but unable to run, for want of a key or the like. */
  Incomplete: "incomplete",
  /** Able to run. */
  Ready: "ready",
} as const;

export type TileTone = (typeof TileTone)[keyof typeof TileTone];

const TONES: Record<TileTone, string> = {
  [TileTone.Quiet]: "well text-muted",
  [TileTone.Incomplete]: "border border-border bg-surface-secondary",
  [TileTone.Ready]: "border border-border bg-surface",
};

/**
 * A provider's tile in a grid of tabs, which opens the provider's settings below the grid. It is
 * named for the provider, then says what state it is in.
 */
function ProviderTile({
  id,
  mark,
  name,
  state,
  tone,
  badge,
  onOpen,
}: {
  id: string;
  mark: ReactNode;
  name: string;
  state: string;
  tone: TileTone;
  /** What sets this provider apart from the others, such as being the default. */
  badge?: string;
  onOpen: () => void;
}) {
  const tile = useSought<HTMLDivElement>(name, onOpen);

  return (
    <Tab
      ref={tile}
      id={id}
      className={cn(
        "grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-3 rounded-lg p-3 ring-offset-2 ring-offset-surface outline-none",
        TONES[tone],
        "data-focus-visible:ring-2 data-focus-visible:ring-focus not-data-selected:data-hovered:border-muted data-selected:ring-2 data-selected:not-data-focus-visible:ring-foreground"
      )}>
      {mark}
      <span className="col-span-2 flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{name}</span>
        <span className="truncate text-xs text-muted">{state}</span>
      </span>
      {/* Placed beside the mark but last in order, so the tab is named for its provider first. */}
      {badge ? (
        <span className="col-start-2 row-start-1 text-xs text-accent">
          {badge}
        </span>
      ) : null}
    </Tab>
  );
}

/**
 * Providers as a row of tiles, each opening below it with what it takes to run. It composes
 * react-aria's tabs, since HeroUI's draw a segmented control.
 */
export function ProviderTabs<Id extends string>({
  label,
  action,
  tiles,
  selected,
  onOpen,
  panel,
}: {
  label: string;
  /** What ends the label's row, such as adding a provider. */
  action?: ReactNode;
  tiles: (Omit<ComponentProps<typeof ProviderTile>, "onOpen"> & { id: Id })[];
  selected: Id;
  onOpen: (id: Id) => void;
  panel: (id: Id) => ReactNode;
}) {
  const labelId = useId();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <span id={labelId} className="text-xs text-muted">
          {label}
        </span>
        {action}
      </div>
      <Tabs
        selectedKey={selected}
        onSelectionChange={(key) => {
          const tile = tiles.find(({ id }) => id === key);

          if (tile) onOpen(tile.id);
        }}
        className="flex flex-col gap-3">
        <TabList
          aria-labelledby={labelId}
          className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
          {tiles.map((tile) => (
            <ProviderTile
              key={tile.id}
              {...tile}
              onOpen={() => onOpen(tile.id)}
            />
          ))}
        </TabList>
        {tiles.map(({ id }) => (
          <TabPanel
            key={id}
            id={id}
            className="outline-none data-focus-visible:ring-2 data-focus-visible:ring-focus">
            {panel(id)}
          </TabPanel>
        ))}
      </Tabs>
    </div>
  );
}

/** Whether the app runs on the provider opened, and putting it in use once it can run. */
export function ProviderUseRow({
  mark,
  name,
  description,
  inUse,
  ready,
  isPending,
  onUse,
}: {
  mark: ReactNode;
  name: string;
  /** What the provider in use does. */
  description: string;
  inUse: boolean;
  ready: boolean;
  isPending: boolean;
  onUse: () => void;
}) {
  const { t } = useTranslation();

  return (
    <SettingsRow
      label={
        <span className="flex items-center gap-2">
          {mark}
          {name}
        </span>
      }
      description={
        inUse
          ? description
          : ready
            ? t("settings.provider-use.ready")
            : t("settings.provider-use.not-ready")
      }
      actions={
        inUse ? null : (
          <Button
            size="sm"
            variant="secondary"
            isDisabled={!ready}
            isPending={isPending}
            onPress={onUse}>
            {t("settings.provider-use.use")}
          </Button>
        )
      }
    />
  );
}
