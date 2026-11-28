import { cn, Tabs, type TabsItem, type TabsProps } from "@cloudflare/kumo";
import type { ReactNode } from "react";

export interface ResourceMode {
  /** The resource's sub-views, in the dashboard's order: Overview, Metrics, Deployments, …, Settings. */
  tabs: TabsItem[];
  /** The current tab (from the route), so other navigation keeps it in sync. */
  tab: string;
  onTabChange: (value: string) => void;
  /**
   * The switcher shown after the breadcrumbs in the top bar (production, preview): use
   * `TopBarSwitcher`. On phones, where the reference shell hides the crumbs, it moves with the
   * resource's name onto a line above the tabs.
   */
  switcher?: ReactNode;
  /**
   * `underline` (default): Kumo's underline tabs over one hairline. `segmented`: Kumo's segmented
   * track, as the dashboard draws a resource page, with no rule; its scroll buttons (when the
   * tabs overflow) take their names from `labels`.
   */
  variant?: "underline" | "segmented";
  /** Kumo `Tabs` labels (the segmented track's scroll buttons), from the screen's catalog. */
  labels?: TabsProps["labels"];
  /**
   * Secondary text that belongs to the actions, e.g. why some are disabled: right-aligned under
   * the header row (wide) or after the actions line (narrow); not focusable.
   */
  actionsNote?: ReactNode;
}

/**
 * The header of a resource page (`PageLayout resource`): Kumo's `Tabs` with the page's actions on
 * the right, the primary action last. Underline tabs (the default) sit over one hairline (Kumo's
 * own list border is turned off, so the active indicator always sits on this one rule: under the
 * whole row when the page is wide, under the tab line when it is narrow and the actions go below);
 * segmented tabs are a track of their own and draw no rule. The title is the page's visually
 * hidden `h1`, so the page keeps one heading without a large title. In the DOM the tabs come
 * before the actions, so focus moves: crumbs and switcher (top bar; on phones the line above the
 * tabs), the tab bar (one stop, plus the segmented track's scroll buttons when they show; arrow
 * keys move between tabs, Enter or Space opens one), then the actions, then the content. A tab bar
 * wider than the page (a phone) scrolls sideways; underline tabs have no scroll buttons, and the
 * arrow keys bring the focused tab into view.
 *
 * `phone`: the page's crumbs live in a frame's top bar (`PageCrumbsSlot`), which the reference
 * shell hides below `sm` (DESIGN.md §1). Below `sm` the header then shows the resource's name
 * (`aria-hidden`: the `h1` names it) and the switcher on a line of their own above the tabs, so a
 * phone still says which resource this is and the switcher stays reachable.
 */
export function ResourceHeader({
  title,
  actions,
  resource,
  phone = false,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  resource: ResourceMode;
  phone?: boolean;
}) {
  const segmented = resource.variant === "segmented";
  const phoneLine = phone && (title !== undefined || resource.switcher);
  // Never a wrapping row: wrapped, the rule would sit under the actions and leave the tabs and
  // their indicator above it with none. Wide (the page container ≥ 48 rem): one line, the tab list
  // the part that shrinks and scrolls, the actions fixed. Narrow: the tab line spans the width and
  // the actions follow on their own line, so the focus order (tabs, then actions) is also the
  // visual one.
  const row = (
    <div
      className={cn(
        "flex flex-col gap-3 @3xl/page:flex-row @3xl/page:gap-6",
        segmented
          ? "@3xl/page:items-center"
          : "@3xl/page:items-end @3xl/page:border-b @3xl/page:border-kumo-hairline",
      )}
      data-resource-header=""
    >
      {title !== undefined && <h1 className="sr-only">{title}</h1>}
      <div
        className={cn(
          "min-w-0 @3xl/page:min-w-40 @3xl/page:flex-1",
          !segmented && "border-b border-kumo-hairline @3xl/page:border-b-0",
        )}
        data-resource-tabs=""
      >
        <Tabs
          variant={segmented ? "segmented" : "underline"}
          tabs={resource.tabs}
          value={resource.tab}
          onValueChange={(next) => resource.onTabChange(String(next))}
          className="w-full min-w-0"
          {...(segmented ? {} : { listClassName: "border-b-0" })}
          {...(resource.labels ? { labels: resource.labels } : {})}
        />
      </div>
      {actions && (
        <div
          className={cn(
            "flex min-w-0 shrink-0 flex-wrap items-center gap-2 @3xl/page:flex-nowrap",
            !segmented && "@3xl/page:pb-2",
          )}
        >
          {actions}
        </div>
      )}
    </div>
  );
  const note = resource.actionsNote ?? null;
  if (!phoneLine && note === null) return row;
  return (
    <div className="flex flex-col gap-3" data-resource-page-header="">
      {phoneLine && (
        <div className="flex min-w-0 items-center gap-2 sm:hidden" data-resource-phone="">
          {title !== undefined && (
            <span aria-hidden="true" className="min-w-0 truncate font-semibold text-kumo-default">
              {title}
            </span>
          )}
          {resource.switcher}
        </div>
      )}
      {row}
      {note !== null && (
        <p className="-mt-1 text-end text-kumo-subtle text-sm" data-resource-actions-note="">
          {note}
        </p>
      )}
    </div>
  );
}
