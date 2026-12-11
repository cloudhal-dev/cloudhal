/**
 * The page editor's page proposals (RFC-0058 §6, phase C6b): the page's open proposals from C3's
 * REST routes, what accepting each whole would make of the page now (its marks), the one whose
 * result the preview column shows, and deciding. Live: refreshed when the page's room says the page
 * changed (`changed`, `pagePatched`) or that it filed an agent's write as a proposal
 * (`notice {code: "proposal_filed"}`, #627), at most every 2 s. The list is also asked again every
 * 60 s while the editor is open, for a tab that is not live or a room an older server runs.
 */
import type { LiveFrame, Page } from "@cloudhal/core-contracts";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api.ts";
import { type ProposalMark, proposalMarks } from "../../lib/page-proposal-marks.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";

/** Room frames that mean the page changed. */
const CHANGES = new Set<LiveFrame["kind"]>(["changed", "pagePatched"]);
/** Room frames that mean the page's proposals changed: the page itself, or a filing (#627). */
const refreshes = (frame: LiveFrame): boolean =>
  CHANGES.has(frame.kind) || (frame.kind === "notice" && frame.code === "proposal_filed");
const THROTTLE_MS = 2_000;
/** The fallback poll: a live room tells its people when it files a proposal. */
export const PROPOSALS_POLL_MS = 60_000;

/** The proposal whose result the preview column shows, and the components chosen. */
export interface ProposalPreviewing {
  proposalId: string;
  /** Absent: all of them. */
  components?: readonly string[];
}

export type Decision =
  | { id: string; accept: true; components?: readonly string[] }
  | { id: string; accept: false };

export function usePageProposals({
  siteId,
  pageId,
  room,
  stored,
}: {
  siteId: string;
  pageId: string;
  room: LiveRoomState;
  /** The page as stored (the editor's last load). */
  stored: Page | undefined;
}) {
  const qc = useQueryClient();
  const key = useMemo(() => ["page-proposals", siteId, pageId] as const, [siteId, pageId]);
  const list = useQuery({
    queryKey: key,
    queryFn: () => api.pageProposals.list(siteId, pageId),
    refetchInterval: PROPOSALS_POLL_MS,
  });
  const items = useMemo(
    () => (list.data ?? []).filter((i) => i.proposal.status === "open"),
    [list.data],
  );

  // The room's changes and filings: the list (and every preview) again, at most every 2 s.
  const { onDoc } = room;
  useEffect(() => {
    let last = Number.NEGATIVE_INFINITY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      last = Date.now();
      timer = undefined;
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["page-proposal-preview", siteId, pageId] });
    };
    const off = onDoc((frame) => {
      if (!refreshes(frame) || timer !== undefined) return false;
      timer = setTimeout(refresh, Math.max(0, last + THROTTLE_MS - Date.now()));
      return false;
    }, false);
    return () => {
      off();
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [onDoc, qc, key, siteId, pageId]);

  // What accepting each whole proposal would make of the page now: its marks.
  const previews = useQueries({
    queries: items.map((item) => ({
      queryKey: ["page-proposal-preview", siteId, pageId, item.proposal.id, "all", stored?.rev],
      queryFn: () => api.pageProposals.preview(siteId, item.proposal.id),
      enabled: item.problem === undefined,
    })),
  });
  // `useQueries` answers a new array each render: the marks follow the answers' times instead.
  const stamp = previews.map((p) => p.dataUpdatedAt).join(" ");
  /** What accepting all of each proposal makes of the page, by proposal id. */
  const proposed = useMemo(
    () => new Map(items.map((item, i) => [item.proposal.id, previews[i]?.data] as const)),
    [items, stamp],
  );
  const marks: ProposalMark[] = useMemo(
    () =>
      items.flatMap((item) =>
        proposalMarks({
          proposalId: item.proposal.id,
          components: item.components,
          current: stored,
          preview: proposed.get(item.proposal.id),
          ...(item.stale ? { stale: item.stale } : {}),
          problem: item.problem,
        }),
      ),
    [items, proposed, stored],
  );

  const [previewing, setPreviewing] = useState<ProposalPreviewing>();
  // A decided (or withdrawn) proposal leaves the preview.
  useEffect(() => {
    if (previewing && !items.some((i) => i.proposal.id === previewing.proposalId))
      setPreviewing(undefined);
  }, [items, previewing]);

  const decide = useMutation({
    mutationFn: (d: Decision) =>
      d.accept
        ? api.pageProposals.accept(siteId, d.id, d.components)
        : api.pageProposals.reject(siteId, d.id),
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });

  return { list, items, marks, proposed, previewing, setPreviewing, decide };
}

export type PageProposalsState = ReturnType<typeof usePageProposals>;
