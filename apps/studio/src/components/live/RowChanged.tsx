/**
 * A list row's "Changed" badge (RFC-0058 phase E4): the page or entry is at another `rev` than
 * when the person last opened it in this browser (`../useSeenMarks.ts`). Nothing without a marker,
 * at the `off` live level, or before Studio knows who is looking.
 */
import { Badge, Tooltip } from "@cloudhal/ui";
import { useT } from "../../i18n/index.tsx";
import type { SeenKind } from "../../lib/seen-marks.ts";
import { useSeenMarks } from "../useSeenMarks.ts";

export function RowChanged({
  siteId,
  kind,
  node,
}: {
  siteId: string;
  kind: SeenKind;
  node: { id: string; rev: number };
}) {
  const seen = useSeenMarks(siteId);
  const rev = seen.revOf(kind, node.id);
  if (rev === undefined || rev === node.rev) return null;
  return <SeenBadge mark="changed" testId="row-changed" />;
}

/**
 * The "Changed" or "New" badge of something changed or added since the person's last visit in
 * this browser, its hint in a `Tooltip` (the lists, and the page editor's section cards, E6).
 */
export function SeenBadge({ mark, testId }: { mark: "changed" | "new"; testId: string }) {
  const t = useT("presence");
  return (
    <Tooltip
      content={mark === "new" ? t("presence.seen.newHint") : t("presence.seen.changedHint")}
      render={
        <span className="inline-flex" data-testid={testId}>
          <Badge variant="info">
            {mark === "new" ? t("presence.seen.new") : t("presence.seen.changed")}
          </Badge>
        </span>
      }
    />
  );
}
