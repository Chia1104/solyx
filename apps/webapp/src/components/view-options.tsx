import { Tabs } from "@heroui/react";

import { EnumToggle } from "./enum-toggle.tsx";
import { OptionSelect } from "./option-select.tsx";
import { SEGMENT } from "./segment.ts";

/** The same choices as a menu in narrow containers and a row of tabs or filters elsewhere. */
export function ViewOptions<Id extends string>({
  label,
  options,
  value,
  onChange,
  className,
  tabs,
}: {
  label: string;
  options: { id: Id; label: string }[];
  value: NoInfer<Id>;
  onChange: (id: Id) => void;
  className: string;
  /** The enclosing Tabs owns selection and keyboard navigation for a tab list. */
  tabs?: boolean;
}) {
  return (
    <div className={className}>
      <OptionSelect
        compact
        aria-label={label}
        options={options}
        value={value}
        onChange={onChange}
        className="option-menu hidden"
      />
      <div className="option-row">
        {tabs ? (
          <Tabs.ListContainer>
            <Tabs.List aria-label={label}>
              {options.map((option) => (
                <Tabs.Tab
                  key={option.id}
                  id={option.id}
                  className={`${SEGMENT} w-auto`}>
                  {option.label}
                  <Tabs.Indicator />
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs.ListContainer>
        ) : (
          <EnumToggle
            aria-label={label}
            options={options.map(({ id }) => id)}
            labelOf={(_, index) => options[index].label}
            value={value}
            onChange={onChange}
            className="gap-1"
          />
        )}
      </div>
    </div>
  );
}
