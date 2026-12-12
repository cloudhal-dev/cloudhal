/**
 * One article in the run review (RFC-0058 E8, DESIGN.md §2as): a flush `SectionCard` named by the
 * article, "3 of 5 ticked" with **Accept all** and **Accept none** in its header, then one row per
 * block group: a checkbox naming the change ("Edited block"), **Open in editor** (the article at
 * that block, `?block=`), and the change as a `BodyDiff` of the block now and after. A group that
 * no longer applies says why under a warning `Badge` and cannot be ticked.
 */
import { bodyDiff } from "@cloudhal/core-ts/body-blocks";
import {
  Badge,
  BodyDiff,
  type BodyDiffLabels,
  Button,
  Checkbox,
  LinkButton,
  SectionCard,
  SectionEmpty,
  SkeletonLine,
  Text,
} from "@cloudhal/ui";
import { Article, PencilSimple, Warning } from "@phosphor-icons/react";
import { useMemo } from "react";
import { useT } from "../../i18n/index.tsx";
import type { ProposalBlockGroup } from "../../lib/api.ts";
import { entryBlockHref } from "../../lib/entry-href.ts";
import { applies, changeOf, countOf, groupKey } from "../../lib/run-review.ts";
import { useBodyDiffLabels } from "../BodyChanges.tsx";
import type { ChoiceChange, ReviewBranch } from "./useRunReview.ts";

export function ArticleReview({
  siteId,
  branch,
  busy,
  onChoose,
}: {
  siteId: string;
  branch: ReviewBranch;
  busy: boolean;
  onChoose: (change: ChoiceChange) => void;
}) {
  const t = useT("runReview");
  const labels = useBodyDiffLabels();
  const { proposal } = branch.item;
  const title = branch.entry?.title || t("runReview.untitled");
  const hrefAt = (block: string | null | undefined) =>
    entryBlockHref(siteId, proposal.nodeId, branch.entry?.collection, block);
  const groups = branch.groups ?? [];
  const { ticked, total } = countOf(groups, branch.choice);
  return (
    <div className="min-w-0" data-review-branch={proposal.id}>
      <SectionCard
        id={`review-${proposal.id}`}
        title={title}
        icon={<Article size={16} />}
        flush
        actions={
          <>
            <Badge variant="secondary">{t("runReview.ticked", { count: ticked, total })}</Badge>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || ticked === total}
              onClick={() => onChoose({ kind: "all", on: true })}
            >
              {t("runReview.acceptAll")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy || ticked === 0}
              onClick={() => onChoose({ kind: "all", on: false })}
            >
              {t("runReview.acceptNone")}
            </Button>
          </>
        }
      >
        {branch.groups === undefined ? (
          branch.failed ? (
            <SectionEmpty
              icon={<Warning size={32} className="text-kumo-inactive" />}
              title={t("runReview.failedGroups")}
            />
          ) : (
            <div className="grid gap-3 px-5 py-4" role="status">
              <span className="sr-only">{t("common.loading")}</span>
              <SkeletonLine minWidth={30} maxWidth={45} />
              <SkeletonLine minWidth={60} maxWidth={90} />
            </div>
          )
        ) : branch.problem !== undefined ? (
          <SectionEmpty
            icon={<Warning size={32} className="text-kumo-inactive" />}
            title={t("runReview.stale")}
            description={t("runReview.problem")}
          />
        ) : (
          <div className="divide-y divide-kumo-hairline">
            {groups.map((group) => (
              <GroupRow
                key={groupKey(group)}
                group={group}
                checked={branch.choice?.ticked.has(groupKey(group)) ?? false}
                busy={busy}
                hrefAt={hrefAt}
                article={title}
                labels={labels}
                onChange={(on) => onChoose({ kind: "one", group, on })}
              />
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

/** The block "Open in editor" reveals: the group's own, or the one an insert follows. */
const revealOf = (group: ProposalBlockGroup): string | null | undefined =>
  group.problem?.reason === "gone"
    ? undefined
    : group.kind === "insert"
      ? group.follows
      : group.block;

function GroupRow({
  group,
  checked,
  busy,
  hrefAt,
  article,
  labels,
  onChange,
}: {
  group: ProposalBlockGroup;
  checked: boolean;
  busy: boolean;
  hrefAt: (block: string | null | undefined) => string;
  article: string;
  labels: BodyDiffLabels;
  onChange: (on: boolean) => void;
}) {
  const t = useT("runReview");
  const open = applies(group);
  const diff = useMemo(
    () => (open ? bodyDiff(group.now ?? "", group.after ?? "") : undefined),
    [open, group.now, group.after],
  );
  const block = revealOf(group);
  return (
    <div
      className="grid min-w-0 gap-3 px-5 py-4"
      data-review-group={groupKey(group)}
      data-stale={open ? undefined : ""}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          label={t("runReview.change", { change: changeOf(group) })}
          checked={checked}
          disabled={busy || !open}
          onCheckedChange={(on: boolean) => onChange(on)}
        />
        {!open && <Badge variant="warning">{t("runReview.stale")}</Badge>}
        <span className="ms-auto">
          <LinkButton
            href={hrefAt(block)}
            variant="ghost"
            size="sm"
            icon={PencilSimple}
            aria-label={
              block
                ? t("runReview.openLabel", { article })
                : t("runReview.openArticle", { article })
            }
          >
            {t("runReview.open")}
          </LinkButton>
        </span>
      </div>
      {diff ? (
        <BodyDiff diff={diff} labels={labels} />
      ) : (
        <Text variant="secondary" size="sm">
          {t("runReview.staleWhy", { reason: group.problem?.reason ?? "invalid" })}
        </Text>
      )}
    </div>
  );
}
