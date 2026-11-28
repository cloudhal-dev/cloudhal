import { Badge, cn, Meter, Text, Tooltip } from "@cloudflare/kumo";
import { Info } from "@phosphor-icons/react";
import { useToggletip } from "./toggletip.ts";

export type UsageState = "normal" | "warning" | "danger";

/** The share of the limit at which a row warns, unless a screen passes its own. */
export const USAGE_WARN_AT = 0.8;

/** `normal` below `warnAt` of the limit, `warning` from there, `danger` at or above the limit. */
export function usageState(used: number, limit: number, warnAt = USAGE_WARN_AT): UsageState {
  if (limit <= 0) return used > 0 ? "danger" : "normal";
  if (used >= limit) return "danger";
  return used >= warnAt * limit ? "warning" : "normal";
}

interface UsageRowBase {
  /** What is measured ("Requests today"), from the screen's catalog. */
  label: string;
  /** `used / limit` (or, without a limit, the figure or "—") as the screen formats it (`formatNumber`), so digits follow the language. */
  valueText: string;
  /** An explanation next to the label, in a toggletip; the button's name is `label` then `text`. */
  info?: { text: string; label: string };
  className?: string;
}

/** A metered row: `limit` is the maximum (`0` is a zero quota, so any use is over it). */
export interface UsageMeterRowMetered extends UsageRowBase {
  used: number;
  limit: number;
  /** The words for the warning and the limit state, shown as a badge and read with the value, so a state is never shown by colour alone. */
  warningLabel: string;
  dangerLabel: string;
  /** The share of the limit that warns (default 0.8). */
  warnAt?: number;
}

/** A figure without a limit (no quota, or none set yet): label, info and value, no meter (#256). */
export interface UsageMeterRowUnmetered extends UsageRowBase {
  used?: number;
  limit: null;
  warningLabel?: string;
  dangerLabel?: string;
  warnAt?: number;
}

export type UsageMeterRowProps = UsageMeterRowMetered | UsageMeterRowUnmetered;

const BAR: Record<UsageState, string | undefined> = {
  normal: undefined,
  warning: "from-kumo-warning via-kumo-warning to-kumo-warning",
  danger: "from-kumo-danger via-kumo-danger to-kumo-danger",
};

/**
 * One row of a usage rail (the dashboard's Usage column): the label with an optional info
 * toggletip, `used / limit`, and a Kumo `Meter` that turns warning at 80 % and danger at the
 * limit, with the state's word as a badge, so it is never shown by colour alone. Kumo's
 * `Meter.label` is a plain string, so the visible row is this block's own. The meter keeps its
 * label for screen readers and reads `valueText` (and the state) as its value. Every word is a
 * prop.
 */
export function UsageMeterRow(props: UsageMeterRowProps) {
  if (props.limit === null) return <UsageValueRow {...props} />;
  return <MeteredRow {...props} />;
}

/**
 * A usage figure with no limit: the same row as a metered one (label, info toggletip, value in
 * tabular figures), with no meter and no badge, and `data-usage-state="none"`. Nothing else names
 * it, so the label and value are read as they are.
 */
function UsageValueRow({ label, valueText, info, className }: UsageMeterRowUnmetered) {
  return (
    <div className={cn("grid min-w-0 gap-2", className)} data-usage-state="none">
      <div className="flex min-w-0 items-center justify-between gap-4">
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate">
            <Text as="span" variant="secondary">
              {label}
            </Text>
          </span>
          {info && <InfoToggletip text={info.text} label={info.label} />}
        </span>
        <span className="flex shrink-0 items-center gap-2 tabular-nums">
          <Text as="span" bold>
            {valueText}
          </Text>
        </span>
      </div>
    </div>
  );
}

function MeteredRow({
  label,
  used,
  limit,
  valueText,
  info,
  warningLabel,
  dangerLabel,
  warnAt = USAGE_WARN_AT,
  className,
}: UsageMeterRowMetered) {
  const state = usageState(used, limit, warnAt);
  const word = state === "danger" ? dangerLabel : state === "warning" ? warningLabel : undefined;
  // A fractional limit (0.5 GB) is a real maximum; only a missing one falls back to 1.
  const max = limit > 0 ? limit : 1;
  return (
    <div className={cn("grid min-w-0 gap-2", className)} data-usage-state={state}>
      <div className="flex min-w-0 items-center justify-between gap-4">
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate" aria-hidden="true">
            <Text as="span" variant="secondary">
              {label}
            </Text>
          </span>
          {info && <InfoToggletip text={info.text} label={info.label} />}
        </span>
        <span className="flex shrink-0 items-center gap-2" aria-hidden="true">
          {word && <Badge variant={state === "danger" ? "error" : "warning"}>{word}</Badge>}
          <span className="tabular-nums">
            <Text as="span" bold>
              {valueText}
            </Text>
          </span>
        </span>
      </div>
      <Meter
        label={label}
        value={Math.min(Math.max(used, 0), max)}
        max={max}
        customValue={valueText}
        getAriaValueText={() => (word ? `${valueText}, ${word}` : valueText)}
        // Kumo's own label row stays for screen readers (it names the meter); the row above shows it.
        className="gap-0 [&>div:first-child]:sr-only"
        indicatorClassName={cn("motion-reduce:transition-none", BAR[state])}
      />
    </div>
  );
}

/**
 * A 16 px info button whose text opens on hover, focus and press (a toggletip). The text is also
 * inside the button for screen readers (the tooltip popup is portaled and describes nothing): the
 * button's name is its contents, `label` then `text`, as `ToggletipBadge` does.
 */
function InfoToggletip({ text, label }: { text: string; label: string }) {
  const { tooltip, onPress } = useToggletip();
  return (
    <Tooltip
      {...tooltip}
      content={<span className="block max-w-72">{text}</span>}
      render={(props) => (
        <button
          {...props}
          type="button"
          onClick={(event) => {
            props.onClick?.(event);
            onPress();
          }}
          className={cn(
            props.className,
            "inline-flex h-lh shrink-0 cursor-default items-center rounded-full text-kumo-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand",
          )}
        />
      )}
    >
      <Info size={16} aria-hidden="true" />
      <span className="sr-only">
        {label}. {text}
      </span>
    </Tooltip>
  );
}
