/**
 * RFC-0051 §4 in the editors: a banner over a page or article whose draft holds blocks the site no
 * longer draws, with **Repair** (the drafts only, one snapshot, never a publish). The result is a
 * toast; the node's query is refreshed, so the editor shows the repaired draft. Lazy: loads with
 * the editors (`bundle-budget.ts` `LAZY_ONLY`).
 */
import { Banner, Button, LinkButton } from "@cloudhal/ui";
import { Wrench } from "@phosphor-icons/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useT } from "../i18n/index.tsx";
import { blockHealthApi, blockHealthKeys, type RepairResult } from "../lib/api/block-health.ts";
import { apiErrorText } from "../lib/api-errors.ts";
import { useToast } from "./Toast.ts";
import { useGate } from "./useMe.ts";

/** The toast after a repair: what it fixed, and what is left for a person. */
export function useRepairToast() {
  const t = useT("blockHealth");
  const toast = useToast();
  return (r: RepairResult) => {
    const fixed = r.repaired.length;
    // what still needs a person: a node that moved meanwhile first (try again), else the rest
    const notes = r.skipped.length
      ? t("blockHealth.result.skipped", { count: r.skipped.length })
      : r.left.length
        ? t("blockHealth.result.left", { count: r.left.length })
        : undefined;
    if (fixed > 0) toast.success(t("blockHealth.result.repaired", { count: fixed }), notes);
    else
      toast.notice({
        id: `repair-blocks-${Date.now()}`,
        title: t("blockHealth.result.nothing"),
        description: notes,
        tone: "info",
      });
  };
}

export interface BrokenBlocksBannerProps {
  siteId: string;
  /** Whose editor: its query (`["page", …]`, `["entry", …]`) is refreshed after a repair. */
  kind: "page" | "entry";
  /** The node as last saved: the banner checks again after every save (`rev`). */
  node: { id: string; rev: number };
  /** Unsaved edits: a repair would conflict with them, so it waits for a save. */
  dirty: boolean;
}

export function BrokenBlocksBanner({ siteId, kind, node, dirty }: BrokenBlocksBannerProps) {
  const nodeId = node.id;
  const t = useT("blockHealth");
  const qc = useQueryClient();
  const toast = useToast();
  const showResult = useRepairToast();
  const gate = useGate("pages.write");
  const broken = useQuery({
    queryKey: blockHealthKeys.node(siteId, nodeId, node.rev),
    queryFn: () => blockHealthApi.list(siteId, { nodeIds: [nodeId] }),
  });
  const repair = useMutation({
    mutationFn: () => blockHealthApi.repair(siteId, { nodeIds: [nodeId] }),
    onSuccess: async (r) => {
      showResult(r);
      await Promise.all([
        qc.invalidateQueries({ queryKey: [kind, siteId, nodeId] }),
        qc.invalidateQueries({ queryKey: blockHealthKeys.all(siteId) }),
        qc.invalidateQueries({ queryKey: ["snapshots", siteId] }),
      ]);
    },
    onError: (e) => toast.error(apiErrorText(t, e)),
  });
  const blocks = broken.data?.blocks ?? [];
  if (blocks.length === 0) return null;
  const fixable = blocks.filter((b) => b.migratable).length;
  const disabledReason = gate.reason ?? (dirty ? t("blockHealth.banner.saveFirst") : undefined);
  return (
    <Banner
      variant="alert"
      icon={<Wrench weight="fill" />}
      title={t("blockHealth.banner.title", { count: blocks.length })}
      description={
        fixable > 0
          ? t("blockHealth.banner.repairable", { fixable })
          : t("blockHealth.banner.manual")
      }
      action={
        <>
          {fixable > 0 && (
            <Button
              variant="secondary"
              icon={<Wrench />}
              loading={repair.isPending}
              disabled={disabledReason !== undefined}
              title={disabledReason}
              onClick={() => repair.mutate()}
              data-testid="repair-blocks"
            >
              {t("blockHealth.repair")}
            </Button>
          )}
          <LinkButton variant="ghost" href={`/sites/${siteId}/block-health`}>
            {t("blockHealth.banner.details")}
          </LinkButton>
        </>
      }
    />
  );
}
