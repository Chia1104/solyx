import { useRef, useState } from "react";

import {
  Dropdown,
  Header,
  Label,
  ToggleButton,
  ToggleButtonGroup,
  cn,
} from "@heroui/react";
import { dropdownVariants } from "@heroui/styles";
import {
  Bookmark01Icon,
  Briefcase01Icon,
  ChartLineData01Icon,
  DiamondIcon,
  FireIcon,
  Flag01Icon,
  GlobalIcon,
  Rocket01Icon,
  StarIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { useDebouncedCallback } from "@tanstack/react-pacer";
import { Menu, Popover } from "react-aria-components";
import { useTranslation } from "react-i18next";

import { Market } from "@solyx/core/market";
import { isEnumValue } from "@solyx/utils/is";

import { Icon } from "../components/icon.tsx";
import { PaneSection } from "../components/pane-section.tsx";
import { SEGMENT_CHOICE } from "../components/segment.ts";
import { PositionList } from "../modules/account/position-list.tsx";
import { Watchlist } from "../modules/watchlist/watchlist.tsx";

import { CategoryIcon, useLayoutStore } from "./layout-store.ts";

// How far a sideways swipe over the lists travels before it moves to the next category.
const SWIPE_DISTANCE = 60;

// A swipe ends once the wheel has been still this long, so one swipe moves one category.
const SWIPE_SETTLE_MS = 200;

// The category that leaves every market in, `null` in the layout store.
const EVERY_MARKET = "all";

/** The categories in the order their dots lie: every market, then each market alone. */
const CATEGORIES: (Market | null)[] = [null, ...Object.values(Market)];

const categoryKey = (market: Market | null) => market ?? EVERY_MARKET;

const GLYPHS: Record<Exclude<CategoryIcon, "dot">, IconSvgElement> = {
  [CategoryIcon.Star]: StarIcon,
  [CategoryIcon.Chart]: ChartLineData01Icon,
  [CategoryIcon.Briefcase]: Briefcase01Icon,
  [CategoryIcon.Globe]: GlobalIcon,
  [CategoryIcon.Flag]: Flag01Icon,
  [CategoryIcon.Flame]: FireIcon,
  [CategoryIcon.Bookmark]: Bookmark01Icon,
  [CategoryIcon.Rocket]: Rocket01Icon,
  [CategoryIcon.Diamond]: DiamondIcon,
};

function useCategoryName() {
  const { t } = useTranslation();

  return (market: Market | null) =>
    market === null ? t("market-filter.every") : t(`market.${market}`);
}

/**
 * A category's mark, centered in a box as wide as an icon so a dot lines up with the icons beside
 * it; the icon drops the margin HeroUI gives an icon in a button, which would push it off center.
 */
function CategoryGlyph({ icon }: { icon: CategoryIcon }) {
  return (
    <span aria-hidden className="grid size-4 shrink-0 place-items-center">
      {icon === CategoryIcon.Dot ? (
        <span className="size-1.5 rounded-full bg-current" />
      ) : (
        <Icon icon={GLYPHS[icon]} className="m-0 size-3.5" />
      )}
    </span>
  );
}

/**
 * The lists the user follows and holds in the category picked, under its name. A category picked
 * slides in from its side, and a sideways swipe over the lists moves to the next.
 */
export function CategoryLists() {
  const { t } = useTranslation();
  const name = useCategoryName();
  const market = useLayoutStore((state) => state.symbolsMarket);
  const setMarket = useLayoutStore((state) => state.setSymbolsMarket);

  const index = CATEGORIES.indexOf(market);
  const [last, setLast] = useState(index);
  const [forward, setForward] = useState<boolean | null>(null);

  if (index !== last) {
    setLast(index);
    setForward(index > last);
  }

  const swipe = useRef({ distance: 0, moved: false });

  // Cancelled as the component unmounts.
  const settle = useDebouncedCallback(
    () => {
      swipe.current = { distance: 0, moved: false };
    },
    { wait: SWIPE_SETTLE_MS }
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col pt-2"
      onWheel={(event) => {
        if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;

        settle();

        const current = swipe.current;

        if (current.moved) return;

        current.distance += event.deltaX;

        if (Math.abs(current.distance) < SWIPE_DISTANCE) return;

        current.moved = true;

        // Past either end there is no category to move to.
        const next = CATEGORIES[index + Math.sign(current.distance)];

        if (next !== undefined) setMarket(next);
      }}>
      <h2 className="sr-only">{name(market)}</h2>
      <CategoryFilter />
      <div
        key={categoryKey(market)}
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto",
          forward !== null &&
            cn(
              forward
                ? "animate-[category-in-from-end_200ms_var(--ease-out-quint)]"
                : "animate-[category-in-from-start_200ms_var(--ease-out-quint)]",
              "motion-reduce:animate-[fade-in_200ms_var(--ease-out-quint)]"
            )
        )}>
        <PaneSection title={t("watchlist.title")}>
          <Watchlist market={market} />
        </PaneSection>
        <PaneSection title={t("account.positions")}>
          <PositionList market={market} />
        </PaneSection>
      </div>
    </div>
  );
}

/**
 * A popover keeps the category button's primary action separate from its icon menu.
 */
function CategoryMenu({
  category,
  anchor,
  onClose,
}: {
  category: string;
  anchor: HTMLElement;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const icon = useLayoutStore((state) => state.categoryIcons[category]);

  const setIcon = useLayoutStore((state) => state.setCategoryIcon);
  const slots = dropdownVariants();

  return (
    <Popover
      isOpen
      triggerRef={{ current: anchor }}
      placement="top"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      className={slots.popover()}>
      <Menu
        autoFocus="first"
        aria-label={t("workspace.category-menu")}
        className={slots.menu()}>
        <Dropdown.Section
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={icon ? [icon] : []}
          onSelectionChange={(keys) => {
            const [key] = keys;

            if (isEnumValue(CategoryIcon, key)) setIcon(category, key);

            onClose();
          }}>
          <Header>{t("workspace.category-icon")}</Header>
          {Object.values(CategoryIcon).map((each) => (
            <Dropdown.Item
              key={each}
              id={each}
              textValue={t(`workspace.category-icons.${each}`)}>
              <CategoryGlyph icon={each} />
              <Label>{t(`workspace.category-icons.${each}`)}</Label>
              <Dropdown.ItemIndicator />
            </Dropdown.Item>
          ))}
        </Dropdown.Section>
      </Menu>
    </Popover>
  );
}

/** The market filter for both lists. A right click on a category picks its icon. */
function CategoryFilter() {
  const { t } = useTranslation();
  const name = useCategoryName();
  const market = useLayoutStore((state) => state.symbolsMarket);
  const setMarket = useLayoutStore((state) => state.setSymbolsMarket);
  const icons = useLayoutStore((state) => state.categoryIcons);

  const [menu, setMenu] = useState<{
    category: string;
    anchor: HTMLElement;
  } | null>(null);

  return (
    <>
      <ToggleButtonGroup
        isDetached
        className="w-full shrink-0 gap-1 px-1 py-1"
        aria-label={t("workspace.categories")}
        selectionMode="single"
        disallowEmptySelection
        size="sm"
        selectedKeys={[categoryKey(market)]}
        onSelectionChange={(keys) => {
          const [key] = keys;

          setMarket(isEnumValue(Market, key) ? key : null);
        }}>
        {CATEGORIES.map((each) => {
          const category = categoryKey(each);

          return (
            // The wrapper anchors the menu for both a right click and the menu key.
            <span
              key={category}
              className="flex grow"
              onContextMenu={(event) => {
                event.preventDefault();
                setMenu({ category, anchor: event.currentTarget });
              }}>
              <ToggleButton
                variant="ghost"
                id={category}
                className={cn(SEGMENT_CHOICE, "w-full gap-1 px-1")}>
                {icons[category] ? (
                  <CategoryGlyph icon={icons[category]} />
                ) : null}
                {name(each)}
              </ToggleButton>
            </span>
          );
        })}
      </ToggleButtonGroup>
      {menu === null ? null : (
        <CategoryMenu
          category={menu.category}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}
