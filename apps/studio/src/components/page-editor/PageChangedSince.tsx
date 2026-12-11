/**
 * The page editor's "changed since your last visit" banner (RFC-0058 phase E6, `usePageChanges`):
 * E5's banner (`ChangedSinceBanner`) with the page's words: how many sections and fields changed,
 * how many sections are new, the sections removed by name (their kind, and their heading, first
 * line, alt text, collection or block type where the marker kept one), who changed the blocks.
 */
import { formatList, useI18n, useT } from "../../i18n/index.tsx";
import type { SeenSectionName } from "../../lib/seen-marks.ts";
import { ChangedSinceBanner } from "../article-editor/ChangedSince.tsx";
import type { PageChangesState } from "./usePageChanges.ts";

const partsOf = (sections: number, fields: number) =>
  sections > 0 && fields > 0 ? "both" : sections > 0 ? "sections" : "fields";

export function PageChangedSince({
  changes,
  blockTitle,
}: {
  changes: PageChangesState;
  /** A block type's title (component sections). */
  blockTitle: (type: string) => string;
}) {
  const t = useT();
  const tp = useT("presence");
  const { locale } = useI18n();
  const { shown } = changes;
  if (!shown) return null;
  const nameOf = ({ kind, text }: SeenSectionName): string => {
    if (kind === "component" && text !== undefined) return blockTitle(text);
    const label = t(`editor.sectionKinds.${kind}`);
    return text === undefined ? label : tp("presence.seen.sectionNamed", { kind: label, text });
  };
  const changed = shown.sections.filter((s) => !s.added).length;
  const added = shown.sections.length - changed;
  const fields = shown.fields.length;
  const lines: string[] = [];
  if (changed + fields > 0)
    lines.push(
      tp("presence.seen.pageCounts", {
        parts: partsOf(changed, fields),
        sections: changed,
        fields,
      }),
    );
  if (added > 0) lines.push(tp("presence.seen.sectionsNew", { count: added }));
  const removed = shown.removed;
  if (removed.length > 0) {
    const names = removed.flatMap((r) => (r.name ? [nameOf(r.name)] : []));
    lines.push(
      names.length === removed.length
        ? tp("presence.seen.sectionsRemoved", {
            count: removed.length,
            names: formatList(locale, names),
          })
        : tp("presence.seen.sectionsRemovedCount", { count: removed.length }),
    );
  }
  return (
    <ChangedSinceBanner
      since={shown.since}
      lines={lines}
      by={shown.by}
      canStep={shown.sections.length + fields > 0}
      onNext={changes.next}
      onMarkSeen={changes.markSeen}
    />
  );
}
