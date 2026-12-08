import { Button, cn, Popover, Text } from "@cloudflare/kumo";
import type { ReactNode } from "react";

export interface LivePanelProps {
  /** The trigger's words ("2 claims · 23 agents"), from the screen's catalog. */
  text: string;
  /** The trigger's accessible name when it says more than `text` ("Live activity: 2 claims …"). */
  label?: string;
  /** 16 px Phosphor icon before the trigger's words. */
  icon?: ReactNode;
  /** The panel's heading ("Live activity"). */
  title: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `LivePanelSection`s. */
  children: ReactNode;
}

/**
 * A live room's activity behind a small ghost button in an editor header (RFC-0058 §8, phase B6):
 * a Kumo `Popover` panel, flush like the notification panel, holding sections of `LiveList` rows
 * (agent runs with Stop, claims with Release and Take over). Every word is a prop.
 */
export function LivePanel({
  text,
  label,
  icon,
  title,
  open,
  onOpenChange,
  children,
}: LivePanelProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger
        render={
          <Button variant="ghost" size="sm" icon={icon} aria-label={label} data-live-panel>
            {text}
          </Button>
        }
      />
      <Popover.Content
        align="end"
        positionMethod="fixed"
        className="w-96 max-w-[calc(100vw-1rem)] gap-0 overflow-hidden p-0"
      >
        <div className="flex min-h-12 items-center border-kumo-hairline border-b px-4 py-2.5">
          <Popover.Title>{title}</Popover.Title>
        </div>
        <div className="max-h-[min(32rem,70svh)] min-w-0 divide-y divide-kumo-hairline overflow-y-auto">
          {children}
        </div>
      </Popover.Content>
    </Popover>
  );
}

/** One group of a `LivePanel`: a small heading over its rows. */
export function LivePanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-1 pt-3" aria-label={title}>
      <Text as="h3" variant="secondary" size="sm" bold>
        <span className="px-4">{title}</span>
      </Text>
      {children}
    </section>
  );
}

export interface LiveListProps {
  /** The list's accessible name. */
  label: string;
  /** `LiveListRow`s. */
  children: ReactNode;
  className?: string;
}

/** Rows divided by hairlines: a panel's claims and runs, or the work board's items. */
export function LiveList({ label, children, className }: LiveListProps) {
  return (
    <ul aria-label={label} className={cn("min-w-0 divide-y divide-kumo-hairline", className)}>
      {children}
    </ul>
  );
}

export interface LiveListRowProps {
  /** A `PresenceChip`, a `Badge` or a 16 px icon, aligned with the first line of the title. */
  lead?: ReactNode;
  /** One line: the intent, or who and how many ("23 agents · Translation run"). */
  title: ReactNode;
  /** Under the title, muted: who holds it, where, whom it acts for. */
  detail?: ReactNode;
  /** The row's buttons, one row, wrapping on phones. */
  actions?: ReactNode;
  className?: string;
  /** Test and styling hooks (`data-*`). */
  [data: `data-${string}`]: string | undefined;
}

/** One row: lead, title over detail, then its actions. */
export function LiveListRow({
  lead,
  title,
  detail,
  actions,
  className,
  ...data
}: LiveListRowProps) {
  return (
    <li
      className={cn("flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3", className)}
      {...data}
    >
      {lead && <span className="flex h-lh shrink-0 items-center">{lead}</span>}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <Text as="span">{title}</Text>
        {detail && (
          <Text as="span" variant="secondary" size="sm">
            {detail}
          </Text>
        )}
      </span>
      {actions && <span className="flex shrink-0 flex-wrap items-center gap-2">{actions}</span>}
    </li>
  );
}
