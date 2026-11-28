import { cn, InlineCopyText, type InlineCopyTextLabels, Tooltip } from "@cloudflare/kumo";
import { useRef, useState } from "react";

export interface CopyIdProps {
  /** The id, shown in mono (truncated when it does not fit) and copied. */
  value: string;
  /** Kumo's `InlineCopyText` labels (`copyAction`, `copied`), from the screen's catalog. */
  labels: InlineCopyTextLabels;
  className?: string;
}

/**
 * Whether the id's text is cut off: its own width larger than what it shows. Without layout (no
 * element, or a renderer that measures nothing: both widths 0) it is not, so no tooltip opens.
 */
export function isCutOff(root: HTMLElement | null): boolean {
  if (!root) return false;
  const text = root.querySelector<HTMLElement>(".truncate") ?? root;
  return text.scrollWidth > text.clientWidth;
}

/**
 * A long id (job, account, database) as Kumo's `InlineCopyText`, mono, truncated, with its copy
 * button and its "Copied" announcement, plus a `Tooltip` with the whole value when it is cut off,
 * on hover and on focus, so it can be read as well as copied (#256). Nothing else is added; every
 * word is in `labels`.
 */
export function CopyId({ value, labels, className }: CopyIdProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip
      open={open}
      onOpenChange={(next: boolean) => setOpen(next && isCutOff(ref.current))}
      content={<span className="block max-w-80 break-all font-mono">{value}</span>}
      render={<span ref={ref} className={cn("inline-flex min-w-0 max-w-full", className)} />}
    >
      <InlineCopyText value={value} labels={labels} truncate>
        {value}
      </InlineCopyText>
    </Tooltip>
  );
}
