/**
 * The editors' "changed since your last visit" banner (RFC-0058 phases E5 and E6): what changed,
 * since when and by whom, that the memory is this browser's, with "Next change" and "Mark as
 * seen". `ChangedSinceBanner` draws it from the lines an editor words; `ChangedSince` is the
 * article editor's (`useArticleChanges`), `page-editor/PageChangedSince.tsx` the page editor's.
 * Nothing when there is nothing to show.
 */
import type { Actor } from "@cloudhal/core-contracts";
import { Banner } from "@cloudhal/ui";
import { ClockCounterClockwise } from "@phosphor-icons/react";
import { formatList, useI18n, useT } from "../../i18n/index.tsx";
import { relativeTime } from "../../lib/activity.ts";
import { useNow } from "../useNow.ts";
import type { ArticleChanges } from "./useArticleChanges.ts";

const partsOf = (blocks: number, fields: number) =>
  blocks > 0 && fields > 0 ? "both" : blocks > 0 ? "blocks" : "fields";

export function ChangedSinceBanner({
  since,
  lines,
  by,
  canStep,
  onNext,
  onMarkSeen,
}: {
  /** When the person's marker was last written (ms), if known. */
  since: number | undefined;
  /** What changed, one sentence each, in order. */
  lines: readonly string[];
  /** Who changed the blocks (never the person looking). */
  by: readonly Actor[];
  /** "Next change" has somewhere to go. */
  canStep: boolean;
  onNext: () => void;
  onMarkSeen: () => void;
}) {
  const t = useT("presence");
  const { locale } = useI18n();
  const now = useNow();
  const names = by.map((a) => a.name ?? a.id);
  return (
    <Banner
      icon={<ClockCounterClockwise weight="fill" />}
      title={
        since === undefined
          ? t("presence.seen.title")
          : t("presence.seen.titleWhen", {
              when: relativeTime(new Date(since).toISOString(), locale, now),
            })
      }
      description={
        <span className="grid gap-1">
          {lines.map((line) => (
            <span key={line}>{line}</span>
          ))}
          {names.length > 0 && (
            <span>{t("presence.seen.by", { names: formatList(locale, names) })}</span>
          )}
          <span>{t("presence.seen.perBrowser")}</span>
        </span>
      }
      action={
        <>
          {canStep && (
            <Banner.Action variant="secondary" onClick={onNext}>
              {t("presence.seen.next")}
            </Banner.Action>
          )}
          <Banner.Action onClick={onMarkSeen}>{t("presence.seen.markSeen")}</Banner.Action>
        </>
      }
      data-testid="changed-since"
    />
  );
}

export function ChangedSince({ changes }: { changes: ArticleChanges }) {
  const t = useT("presence");
  const { shown } = changes;
  if (!shown) return null;
  const blocks = shown.blocks.length;
  const fields = shown.fields.length;
  const lines: string[] = [];
  if (blocks + fields > 0)
    lines.push(t("presence.seen.counts", { parts: partsOf(blocks, fields), blocks, fields }));
  if (shown.removed > 0) lines.push(t("presence.seen.removed", { count: shown.removed }));
  return (
    <ChangedSinceBanner
      since={shown.since}
      lines={lines}
      by={shown.by}
      canStep={blocks + fields > 0}
      onNext={changes.next}
      onMarkSeen={changes.markSeen}
    />
  );
}
