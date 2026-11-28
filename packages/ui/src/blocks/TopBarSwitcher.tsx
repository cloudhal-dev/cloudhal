import { DropdownMenu } from "@cloudflare/kumo";
import { CaretUpDown, Check } from "@phosphor-icons/react";
import type { SidebarSwitcherProps } from "./SidebarSwitcher.tsx";

/**
 * The switcher in the top bar after the breadcrumbs (`PageLayout resource={{ switcher }}`), drawn
 * like the dashboard's: the current item's icon and name with an up/down caret, crumb-sized, as
 * wide as its content (not the row's), whatever the sidebar's state. The menu opens at the
 * trigger's start and is sized to the item names (a minimum width, never the trigger's), marks
 * the current item and ends with `extra`. Same props as `SidebarSwitcher`, so one data hook can
 * feed either.
 */
export function TopBarSwitcher({
  current,
  items,
  onSelect,
  extra,
  ariaLabel,
}: SidebarSwitcherProps) {
  const CurrentIcon = current.icon;
  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <button
            type="button"
            aria-label={ariaLabel}
            className="inline-flex min-w-0 max-w-60 shrink cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 font-medium text-kumo-default text-sm outline-none hover:bg-kumo-tint focus-visible:ring-1 focus-visible:ring-kumo-line"
            data-top-bar-switcher=""
          />
        }
      >
        {CurrentIcon && <CurrentIcon className="size-4 shrink-0 text-kumo-brand" weight="fill" />}
        <span className="truncate">{current.name}</span>
        <CaretUpDown className="size-3.5 shrink-0 text-kumo-subtle" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="start" className="min-w-56">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <DropdownMenu.Item
              key={item.id}
              className="cursor-pointer gap-2"
              selected={item.id === current.id}
              onClick={() => onSelect(item)}
            >
              {Icon && <Icon className="size-4 text-kumo-brand" weight="fill" />}
              {item.name}
              {item.id === current.id && <Check className="ms-auto size-4" />}
            </DropdownMenu.Item>
          );
        })}
        {extra}
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}
