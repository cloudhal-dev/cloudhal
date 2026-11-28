import { Badge, Button, cn, SkeletonLine, Text, Tooltip, useLinkComponent } from "@cloudflare/kumo";
import { CaretLeft, CaretRight, Info, Minus, TrendDown, TrendUp } from "@phosphor-icons/react";
import {
  Children,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  compareValues,
  createAnalyticsFormatter,
  type DeltaTone,
  type StatDelta,
} from "./analytics-format.ts";
import { DirectionalIcon } from "./DirectionalIcon.tsx";
import { InsetPanel } from "./InsetPanel.tsx";

export interface StatTileProps {
  /** What is counted ("Page views"). */
  label: string;
  /** The number; `null`/`undefined` reads as "—" (no data). */
  value: number | null | undefined;
  /** Studio locale (`Intl`), for the value and the delta. */
  locale: string;
  /** Formats the value instead of `Intl.NumberFormat` ("1.4" views per visit). */
  format?: (value: number) => string;
  /** The previous period's value; the delta is computed from it (±2 % reads as no change). */
  previous?: number | null;
  /** A delta the server already computed; wins over `previous`. */
  delta?: StatDelta;
  /**
   * The delta in words, for its tooltip and screen readers: `(formatted, delta) =>`
   * "12% more than the previous 30 days". Without it the badge is read as its number.
   */
  describeDelta?: (formatted: string, delta: StatDelta) => string;
  /** `false` when a fall is good news (the badge colours flip). Default `true`. */
  higherIsBetter?: boolean;
  /** A short explanation behind an info button ("Daily unique visitors, summed"). */
  hint?: string;
  /** Accessible name of the info button ("About unique visitors"); defaults to the hint. */
  hintLabel?: string;
  /** Values over the range, drawn as a sparkline under the number. */
  sparkline?: readonly number[];
  /** Screen-reader text for an empty value ("No data"). */
  emptyLabel?: string;
  /**
   * The series is empty: a flat baseline with a "No data" chip in the sparkline's place, so the
   * tile keeps its neighbours' height and says why. A `sparkline` of fewer than two points shows
   * the same; an all-zero series is a real measurement and keeps its line (#256).
   */
  noData?: boolean;
  /** The chip's words ("No data"), from the screen's catalog; without it only the baseline shows. */
  noDataLabel?: string;
  /**
   * The deeper view (the metric's chart). The label becomes a link stretched over the tile (the
   * `dt`/`dd` pair stays); the hint button stays its own control above it. Routed through Kumo's
   * `LinkProvider`.
   */
  href?: string;
  loading?: boolean;
  className?: string;
}

const TONE_ICON: Record<DeltaTone, ReactNode> = {
  up: <TrendUp size={12} weight="bold" />,
  down: <TrendDown size={12} weight="bold" />,
  flat: <Minus size={12} weight="bold" />,
};

function deltaVariant(
  tone: DeltaTone,
  higherIsBetter: boolean,
): "success" | "warning" | "secondary" {
  if (tone === "flat") return "secondary";
  const good = tone === "up" ? higherIsBetter : !higherIsBetter;
  return good ? "success" : "warning";
}

/** The delta pill: success up, warning down, neutral within ±2 % (RFC-0006 §10.1). */
export function DeltaBadge({
  delta,
  locale,
  describe,
  higherIsBetter = true,
}: {
  delta: StatDelta;
  locale: string;
  describe?: StatTileProps["describeDelta"];
  higherIsBetter?: boolean;
}) {
  const fmt = useMemo(() => createAnalyticsFormatter(locale), [locale]);
  const formatted = fmt.delta(delta.tone === "flat" ? 0 : delta.ratio);
  const words = describe?.(formatted, delta);
  const variant = deltaVariant(delta.tone, higherIsBetter);
  const badge = (
    <Badge variant={variant} icon={TONE_ICON[delta.tone]}>
      <span aria-hidden={words ? true : undefined} className="tabular-nums">
        {formatted}
      </span>
      {words && <span className="sr-only">{words}</span>}
    </Badge>
  );
  const frame = { className: "inline-flex", "data-delta": delta.tone, "data-variant": variant };
  return words ? (
    <Tooltip content={words} render={<span {...frame} />}>
      {badge}
    </Tooltip>
  ) : (
    <span {...frame}>{badge}</span>
  );
}

/**
 * A line of values without axes, for a tile or a table cell. Decorative unless `label` is given;
 * the numbers it summarises must be readable elsewhere (the chart's table, the tile's value).
 */
export function Sparkline({
  values,
  label,
  className,
}: {
  values: readonly number[];
  /** Accessible name when the line carries meaning on its own. */
  label?: string;
  className?: string;
}) {
  if (values.length < 2) return null;
  const max = Math.max(...values);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const step = 100 / (values.length - 1);
  const y = (v: number) => 23 - ((v - min) / span) * 22;
  const line = values.map((v, i) => `${(i * step).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  return (
    <svg
      viewBox="0 0 100 24"
      preserveAspectRatio="none"
      // The chart colour (`--color-kumo-brand`, the series blue); `text-kumo-brand` is the orange
      // brand text colour, so the SVG paints through the fill/stroke utilities instead.
      className={cn("block h-6 w-full overflow-visible", className)}
      data-sparkline
      role="img"
      aria-hidden={label ? undefined : true}
    >
      <title>{label ?? ""}</title>
      <polygon points={`0,24 ${line} 100,24`} className="fill-kumo-brand" fillOpacity={0.1} />
      <polyline
        points={line}
        fill="none"
        className="stroke-kumo-brand"
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** The empty series' place: a flat baseline at the sparkline's height, with the chip on it. */
function NoDataBaseline({ label }: { label?: string | undefined }) {
  return (
    <span className="relative flex h-6 items-center justify-center" data-stat-no-data="">
      <span className="absolute inset-x-0 bottom-0 border-kumo-hairline border-b" aria-hidden />
      {label && (
        <span className="relative">
          <Badge variant="secondary">{label}</Badge>
        </span>
      )}
    </span>
  );
}

/**
 * One key figure (DESIGN.md §2v): the label, the value in large tabular figures, a delta badge
 * against the previous period and an optional sparkline. Renders a `dt`/`dd` pair, so it always
 * sits in a `StatTileGroup` (a `dl`). Loading shows skeleton lines in the value's place; an
 * unknown value reads "—".
 */
export function StatTile({
  label,
  value,
  locale,
  format,
  previous,
  delta: deltaProp,
  describeDelta,
  higherIsBetter = true,
  hint,
  hintLabel,
  sparkline,
  emptyLabel,
  noData = false,
  noDataLabel,
  href,
  loading = false,
  className,
}: StatTileProps) {
  const fmt = useMemo(() => createAnalyticsFormatter(locale), [locale]);
  const LinkComponent = useLinkComponent();
  const hasValue = typeof value === "number" && Number.isFinite(value);
  const delta = deltaProp ?? (hasValue ? compareValues(value, previous) : undefined);
  const empty = noData || (sparkline !== undefined && sparkline.length < 2);
  const labelText = (
    <Text as="span" size="sm" variant="secondary" truncate>
      {label}
    </Text>
  );
  return (
    <InsetPanel className={cn("content-start gap-1.5", href && "relative", className)}>
      <dt className="flex min-h-6 min-w-0 items-center gap-1" data-stat-tile={label}>
        {href ? (
          // A stretched link: its ::after covers the tile, so the whole tile leads to the view
          // while the label stays its accessible name and the dl keeps its dt/dd pairs.
          <LinkComponent
            href={href}
            className="min-w-0 rounded-sm outline-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-kumo-brand"
            data-stat-link=""
          >
            {labelText}
          </LinkComponent>
        ) : (
          labelText
        )}
        {hint && (
          <Tooltip
            content={hint}
            render={
              <Button
                variant="ghost"
                size="xs"
                shape="square"
                aria-label={hintLabel ?? hint}
                icon={<Info size={14} />}
                className="relative z-1"
              />
            }
          />
        )}
      </dt>
      <dd className="grid min-w-0 gap-2" aria-busy={loading || undefined}>
        {loading ? (
          <span className="grid py-1">
            <SkeletonLine minWidth={45} maxWidth={70} blockHeight={20} />
          </span>
        ) : (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="tabular-nums" data-stat-value>
              <Text variant="heading" size="lg" as="span">
                {hasValue ? (format ?? fmt.number)(value) : "—"}
              </Text>
              {!hasValue && emptyLabel && <span className="sr-only">{emptyLabel}</span>}
            </span>
            {delta && (
              <DeltaBadge
                delta={delta}
                locale={locale}
                describe={describeDelta}
                higherIsBetter={higherIsBetter}
              />
            )}
          </span>
        )}
        {!loading &&
          (empty ? (
            <NoDataBaseline label={noDataLabel} />
          ) : (
            sparkline && <Sparkline values={sparkline} />
          ))}
      </dd>
    </InsetPanel>
  );
}

export interface StatTileGroupProps {
  /** Accessible name of the list of figures ("Traffic, last 30 days"); in a row, of its scroll region. */
  label?: string;
  /** `compact` keeps two columns (side columns, the editor's Readers card). */
  density?: "base" | "compact";
  /**
   * `grid` (default): a container-query grid. `row`: one row of equal tiles that scrolls sideways
   * inside its frame when they do not fit, never the page (the dashboard's KPI strip, #256).
   */
  layout?: "grid" | "row";
  /** The row's scroll buttons' names ("Previous figures", "Next figures"); needed with `row`. */
  scrollLabels?: { previous: string; next: string };
  className?: string;
  children: ReactNode;
}

/**
 * Lays out `StatTile`s as a description list in a container-query grid: two columns, then three
 * or four in one row once the container has room for them. While three tiles share two columns
 * the third spans both, so no tile is left alone on half a row. `layout="row"` puts them in one
 * scrolling row instead (`StatTileRow`).
 */
export function StatTileGroup({
  label,
  density = "base",
  layout = "grid",
  scrollLabels,
  className,
  children,
}: StatTileGroupProps) {
  const count = Children.toArray(children).length;
  if (layout === "row")
    return (
      <StatTileRow label={label} scrollLabels={scrollLabels} count={count} className={className}>
        {children}
      </StatTileRow>
    );
  return (
    <div className="@container min-w-0">
      <dl
        aria-label={label}
        data-stat-count={count}
        className={cn(
          "grid min-w-0 grid-cols-2 gap-3",
          density === "base" &&
            count === 3 &&
            "@lg:grid-cols-3 [&>:nth-child(3)]:col-span-2 @lg:[&>:nth-child(3)]:col-span-1",
          density === "base" && count >= 4 && "@2xl:grid-cols-4",
          className,
        )}
      >
        {children}
      </dl>
    </div>
  );
}

/** How far the row can scroll towards its start and its end (right-to-left aware). */
function useScrollEdges(ref: RefObject<HTMLElement | null>) {
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      // In right-to-left, scrollLeft runs from 0 to negative values.
      const at = Math.abs(el.scrollLeft);
      setEdges({ start: at > 1, end: at + el.clientWidth < el.scrollWidth - 1 });
    };
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(check);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro?.disconnect();
    };
  }, [ref]);
  return edges;
}

/**
 * The KPI strip: equal tiles (at least 10 rem) in one row, snapping as it scrolls sideways inside
 * a keyboard-reachable region named by `label`; previous and next buttons show only while there is
 * more to scroll that way. The page itself never scrolls sideways.
 */
function StatTileRow({
  label,
  scrollLabels,
  count,
  className,
  children,
}: {
  label: string | undefined;
  scrollLabels: StatTileGroupProps["scrollLabels"];
  count: number;
  className: string | undefined;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const edges = useScrollEdges(ref);
  const scroll = (towards: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: towards * rtl * el.clientWidth * 0.8, behavior: "smooth" });
  };
  const button = (towards: 1 | -1, name: string | undefined, shown: boolean) =>
    shown && name ? (
      <span
        className={cn(
          "absolute inset-y-0 z-1 flex items-center",
          towards < 0 ? "start-0" : "end-0",
        )}
      >
        <Button
          variant="secondary"
          size="sm"
          shape="square"
          aria-label={name}
          icon={<DirectionalIcon icon={towards < 0 ? CaretLeft : CaretRight} size={14} />}
          onClick={() => scroll(towards)}
          data-stat-scroll={towards < 0 ? "previous" : "next"}
        />
      </span>
    ) : null;
  return (
    <div className="relative min-w-0" data-stat-row="">
      <section
        ref={ref}
        aria-label={label}
        // A scroll region must be reachable by keyboard to scroll it (WCAG 2.1.1).
        // biome-ignore lint/a11y/noNoninteractiveTabindex: a keyboard-scrollable region
        tabIndex={0}
        className="min-w-0 snap-x snap-mandatory overflow-x-auto rounded-lg [scrollbar-width:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-kumo-brand"
      >
        <dl
          data-stat-count={count}
          className={cn(
            "grid min-w-full auto-cols-[minmax(10rem,1fr)] grid-flow-col gap-3 *:snap-start",
            className,
          )}
        >
          {children}
        </dl>
      </section>
      {button(-1, scrollLabels?.previous, edges.start)}
      {button(1, scrollLabels?.next, edges.end)}
    </div>
  );
}
