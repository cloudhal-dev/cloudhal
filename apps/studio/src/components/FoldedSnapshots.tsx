/**
 * Folded snapshots (RFC-0059 §4.4, #889): their row stays in the history, their content went into
 * the last snapshot of the same session. What the list, the Compare dialog and a rollback say.
 */
import type { Snapshot } from "@cloudhal/core-contracts";
import {
  Banner,
  InlineCopyText,
  InsetPanel,
  Link,
  LinkButton,
  SectionEmpty,
  SkeletonLine,
  Text,
} from "@cloudhal/ui";
import { GitDiff, Stack, Warning } from "@phosphor-icons/react";
import { useI18n } from "../i18n/index.tsx";
import { absoluteTime } from "../lib/activity.ts";
import { snapshotName } from "../lib/snapshots.ts";
import { ErrorBanner } from "./ErrorBanner.tsx";
import { useSnapshotHeader } from "./useSnapshots.ts";

const changesOf = (siteId: string, id: string) => `/sites/${siteId}/snapshots?diff=${id}`;

/**
 * Under a folded row's label: where it went, as a link to that snapshot's changes. With its time,
 * because the automatic labels of one session read the same ("update_page by <agent>").
 */
export function FoldedInto({
  siteId,
  into,
  all,
}: {
  siteId: string;
  into: string;
  all: readonly Snapshot[] | undefined;
}) {
  const { t, locale } = useI18n("history");
  const target = all?.find((s) => s.id === into);
  const name = target
    ? `${snapshotName(target)} · ${absoluteTime(target.createdAt, locale)}`
    : into;
  return (
    <Text variant="secondary" size="sm" as="span">
      <Link href={changesOf(siteId, into)} variant="inline">
        {t("history.mark.into", { name })}
      </Link>
    </Text>
  );
}

/** The Compare dialog of a folded snapshot: why there is nothing, and where to look instead. */
export function FoldedDiff({ siteId, into }: { siteId: string; into: string }) {
  const { t, locale } = useI18n("history");
  const target = useSnapshotHeader(siteId, into).data;
  return (
    <SectionEmpty
      icon={<Stack size={32} className="text-kumo-inactive" />}
      title={t("history.diff.folded")}
      description={
        target
          ? t("history.diff.foldedDescription", {
              name: snapshotName(target),
              when: absoluteTime(target.createdAt, locale),
            })
          : t("history.diff.foldedPlain")
      }
      contents={
        <LinkButton href={changesOf(siteId, into)} variant="secondary" icon={GitDiff}>
          {t("history.diff.open")}
        </LinkButton>
      }
    />
  );
}

/** Above a diff whose nearest earlier snapshots were folded: what it compares with instead. */
export function JumpedNote({ kept }: { kept: Snapshot }) {
  const { t, locale } = useI18n("history");
  return (
    <Text variant="secondary" size="sm">
      {t("history.diff.jumped", {
        name: snapshotName(kept),
        when: absoluteTime(kept.createdAt, locale),
      })}
    </Text>
  );
}

/** In the rollback dialog of a folded snapshot: the snapshot the live site really goes to. */
export function RollbackTarget({
  siteId,
  into,
  stale,
}: {
  siteId: string;
  into: string;
  /** The server refused the first try: the snapshot was folded after the list loaded. */
  stale: boolean;
}) {
  const { t, locale } = useI18n("history");
  const target = useSnapshotHeader(siteId, into);
  return (
    <>
      {stale && (
        <div role="alert">
          <Banner
            variant="alert"
            size="sm"
            icon={<Warning weight="fill" />}
            title={t("history.rollback.staleTitle")}
            description={t("history.rollback.stale")}
          />
        </div>
      )}
      {target.error ? (
        <ErrorBanner error={target.error} onRetry={() => void target.refetch()} size="sm" />
      ) : (
        <InsetPanel className="gap-1.5">
          <Text variant="secondary" size="sm" as="span">
            {t("history.rollback.target")}
          </Text>
          {target.data ? (
            <div className="grid gap-1" data-testid="rollback-target">
              <Text bold as="span">
                {snapshotName(target.data)}
              </Text>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <Text variant="secondary" size="sm" as="span">
                  {absoluteTime(target.data.createdAt, locale)}
                </Text>
                <InlineCopyText>{target.data.id}</InlineCopyText>
              </div>
            </div>
          ) : (
            <SkeletonLine />
          )}
        </InsetPanel>
      )}
    </>
  );
}
