import { cn, RefreshButton, Select, Toolbar } from "@cloudflare/kumo";
import { MagnifyingGlass } from "@phosphor-icons/react";
import type { ReactNode } from "react";

export interface ListToolbarRefresh {
  onRefresh: () => void;
  /** The icon button's accessible name ("Refresh"), from the screen's catalog. */
  label: string;
  /** Spins while a refetch runs. */
  loading?: boolean;
}

/** One select in the toolbar's control group (a facet, or the sort): Kumo `Select` on a `Toolbar.Button`. */
export interface ListToolbarSelect {
  /** The select's accessible name ("Kind", "Sort by"), from the screen's catalog. */
  label: string;
  value: string;
  /** The options, value → words (Kumo `Select` `items`). */
  items: Record<string, ReactNode>;
  onValueChange: (value: string) => void;
}

export interface ListToolbarProps {
  search: string;
  onSearch: (value: string) => void;
  /** The search field's placeholder and accessible name, from the screen's catalog. */
  placeholder: string;
  /**
   * Free-form filter controls right after the search: "Clear filters", a segmented `Tabs`, or a
   * block that draws its own `Toolbar` (`CommentFilters`, `ScheduleFilters`). Never wrapped in a
   * second frame. Plain facet selects go in `facets`.
   */
  filters?: ReactNode;
  /** Other free-form controls a list needs, after the filters. */
  actions?: ReactNode;
  /** A free-form sort control, after the actions (a plain sort select goes in `sortBy`). */
  sort?: ReactNode;
  /** Facet selects, drawn in the control group (one Kumo `Toolbar`). */
  facets?: ListToolbarSelect[];
  /** The sort select, in the control group after the facets. */
  sortBy?: ListToolbarSelect;
  /** The refresh icon button, always last, right after the control group. */
  refresh?: ListToolbarRefresh;
  /** The control group's accessible name ("Filters"); needed with `facets` or `sortBy`. */
  controlsLabel?: string;
  className?: string;
}

/**
 * The toolbar above every list (DESIGN.md §2a), with fixed slots in a fixed order: the search
 * (it fills the free width), the free-form `filters`, `actions` and `sort`, then the control
 * group, one Kumo `Toolbar` named by `controlsLabel` that draws the facet selects and the sort
 * select (#255), then refresh last. Callers pass data, not `Toolbar` parts, so a `Select` never
 * renders a `Toolbar.Button` outside a `Toolbar`, and every control shares the default height. On
 * phones the group scrolls sideways inside itself, never the page. Refresh stays a Kumo
 * `RefreshButton` just after the group, not one of its items: Base UI's toolbar takes a plain
 * `Toolbar.Button` out of the Tab order (arrow keys only), and refresh must stay a Tab stop. The search is a Kumo `Toolbar`
 * of its own at the default size. The page's primary "Create …" action belongs in `PageLayout
 * actions`, never here. Every word is a prop.
 */
export function ListToolbar({
  search,
  onSearch,
  placeholder,
  filters,
  actions,
  sort,
  facets,
  sortBy,
  refresh,
  controlsLabel,
  className,
}: ListToolbarProps) {
  const selects = [...(facets ?? []), ...(sortBy ? [sortBy] : [])];
  const group = selects.length > 0;
  const controls = filters || actions || sort || group || refresh;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)} data-list-toolbar="">
      <Toolbar className="min-w-48 flex-1 basis-64" aria-label={placeholder}>
        <Toolbar.Button icon={<MagnifyingGlass />} aria-label={placeholder} />
        <Toolbar.Input
          aria-label={placeholder}
          placeholder={placeholder}
          value={search}
          onChange={(e) => onSearch((e.target as HTMLInputElement).value)}
          className="flex-1"
        />
      </Toolbar>
      {controls && (
        <div className="flex max-w-full min-w-0 flex-wrap items-center justify-end gap-2">
          {filters}
          {actions}
          {sort}
          {group && (
            <Toolbar
              aria-label={controlsLabel}
              className="min-w-0 max-w-full overflow-x-auto [scrollbar-width:none]"
              data-list-controls=""
            >
              {selects.map((s) => (
                <Select
                  key={s.label}
                  aria-label={s.label}
                  value={s.value}
                  onValueChange={(v) => s.onValueChange(String(v))}
                  items={s.items}
                  render={<Toolbar.Button />}
                />
              ))}
            </Toolbar>
          )}
          {refresh && (
            <RefreshButton
              variant="secondary"
              aria-label={refresh.label}
              loading={refresh.loading}
              onClick={refresh.onRefresh}
            />
          )}
        </div>
      )}
    </div>
  );
}
