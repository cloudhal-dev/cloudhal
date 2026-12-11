/**
 * The article editor's "changed since your last visit" banner (RFC-0058 phase E5,
 * `useArticleChanges`): how many blocks and fields changed, since when and by whom, that the memory
 * is this browser's, with "Next change" and "Mark as seen". Nothing when there is nothing to show.
 */
import { Banner } from "@cloudhal/ui";
import { ClockCounterClockwise } from "@phosphor-icons/react";
import { formatList, useI18n, useT } from "../../i18n/index.tsx";
import { relativeTime } from "../../lib/activity.ts";
import { useNow } from "../useNow.ts";
import type { ArticleChanges } from "./useArticleChanges.ts";

const partsOf = (blocks: number, fields: number) =>
  blocks > 0 && fields > 0 ? "both" : blocks > 0 ? "blocks" : "fields";

export function ChangedSince({ changes }: { changes: ArticleChanges }) {
  const t = useT("presence");
  const { locale } = useI18n();
  const now = useNow();
  const { shown } = changes;
  if (!shown) return null;
  const blocks = shown.blocks.length;
  const fields = shown.fields.length;
  const names = shown.by.map((a) => a.name ?? a.id);
  return (
    <Banner
      icon={<ClockCounterClockwise weight="fill" />}
      title={
        shown.since === undefined
          ? t("presence.seen.title")
          : t("presence.seen.titleWhen", {
              when: relativeTime(new Date(shown.since).toISOString(), locale, now),
            })
      }
      description={
        <span className="grid gap-1">
          {blocks + fields > 0 && (
            <span>
              {t("presence.seen.counts", { parts: partsOf(blocks, fields), blocks, fields })}
            </span>
          )}
          {shown.removed > 0 && <span>{t("presence.seen.removed", { count: shown.removed })}</span>}
          {names.length > 0 && (
            <span>{t("presence.seen.by", { names: formatList(locale, names) })}</span>
          )}
          <span>{t("presence.seen.perBrowser")}</span>
        </span>
      }
      action={
        <>
          {blocks + fields > 0 && (
            <Banner.Action variant="secondary" onClick={changes.next}>
              {t("presence.seen.next")}
            </Banner.Action>
          )}
          <Banner.Action onClick={changes.markSeen}>{t("presence.seen.markSeen")}</Banner.Action>
        </>
      }
      data-testid="changed-since"
    />
  );
}
