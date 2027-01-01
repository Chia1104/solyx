import { Dropdown, Header, Label, Tooltip } from "@heroui/react";
import type { IconSvgElement } from "@hugeicons/react";

import { Icon } from "./icon.tsx";
import { MenuButton } from "./menu-button.tsx";

interface Option<Id extends string> {
  id: Id;
  label: string;
}

interface Section<Id extends string> {
  id: string;
  /** Left out where the menu has one section alone. */
  label?: string;
  options: Option<Id>[];
}

/**
 * A set of switches folded into a button that shows an icon for them and how many are on. Its
 * menu stays open while the user switches them, and `onChange` gets the switched-on ids in
 * the order `sections` lists them.
 */
export function ToggleMenu<Id extends string>({
  label,
  icon,
  sections,
  selected,
  onChange,
  disallowEmptySelection,
}: {
  label: string;
  icon: IconSvgElement;
  sections: Section<Id>[];
  selected: NoInfer<Id>[];
  onChange: (selected: Id[]) => void;
  disallowEmptySelection?: boolean;
}) {
  return (
    <Dropdown>
      <Tooltip>
        <MenuButton aria-label={`${label}: ${selected.length}`}>
          <Icon icon={icon} />
          <span className="text-muted tabular-nums">{selected.length}</span>
        </MenuButton>
        <Tooltip.Content>{label}</Tooltip.Content>
      </Tooltip>
      <Dropdown.Popover placement="bottom start" className="min-w-40">
        <Dropdown.Menu
          aria-label={label}
          selectionMode="multiple"
          disallowEmptySelection={disallowEmptySelection}
          selectedKeys={selected}
          onSelectionChange={(keys) =>
            onChange(
              sections
                .flatMap(({ options }) => options)
                .filter((option) => keys === "all" || keys.has(option.id))
                .map((option) => option.id)
            )
          }>
          {sections.map((section) => (
            <Dropdown.Section
              key={section.id}
              id={section.id}
              aria-label={section.label ?? label}>
              {section.label ? <Header>{section.label}</Header> : null}
              {section.options.map((option) => (
                <Dropdown.Item
                  key={option.id}
                  id={option.id}
                  textValue={option.label}>
                  <Dropdown.ItemIndicator />
                  <Label>{option.label}</Label>
                </Dropdown.Item>
              ))}
            </Dropdown.Section>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
