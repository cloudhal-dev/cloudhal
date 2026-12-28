/** Snapshot headers for screens that name another snapshot, and the bases a diff can use. */
import type { Snapshot } from "@cloudhal/core-contracts";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "../lib/api.ts";
import { type KeptBases, keptBases } from "../lib/diff.ts";
import { isFoldedError } from "../lib/snapshots.ts";

/** The server's most per list (`GET /snapshots?limit=`). */
const WIDE = 500;

const useSnapshotList = (siteId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["snapshots", siteId],
    queryFn: () => api.snapshots.list(siteId),
    enabled,
  });

/** One snapshot's header: from the list when it is there, else fetched. */
export function useSnapshotHeader(siteId: string, id: string | undefined) {
  const list = useSnapshotList(siteId, id !== undefined);
  const listed = list.data?.find((s) => s.id === id);
  const fetched = useQuery({
    queryKey: ["snapshot", siteId, id],
    queryFn: () => api.snapshots.get(siteId, id as string),
    enabled: id !== undefined && !list.isPending && !listed,
  });
  return {
    data: listed ?? fetched.data,
    error: listed ? null : fetched.error,
    refetch: fetched.refetch,
  };
}

const NONE: KeptBases = { bases: {}, jumped: false, unknown: false };

/**
 * What `snapshot` can be compared against (`keptBases`), with the previous snapshot's header when
 * folded ones were passed over. Asks for a longer list once when the usual one does not reach far
 * enough back; `pending` until that is settled.
 */
export function useDiffBases(
  siteId: string,
  snapshot: Snapshot | undefined,
  publishedSnapshotId: string | undefined,
  enabled: boolean,
) {
  const list = useSnapshotList(siteId, enabled);
  const basesAmong = (...lists: (readonly Snapshot[] | undefined)[]) =>
    snapshot
      ? keptBases(
          snapshot,
          publishedSnapshotId,
          new Map(lists.flatMap((l) => l ?? []).map((s) => [s.id, s])),
        )
      : NONE;
  const near = basesAmong(list.data);
  const wide = useQuery({
    queryKey: ["snapshots", siteId, "wide"],
    queryFn: () => api.snapshots.list(siteId, WIDE),
    enabled: enabled && !list.isPending && near.unknown,
  });
  const found = near.unknown ? basesAmong(list.data, wide.data) : near;
  const pending = enabled && (list.isPending || (near.unknown && wide.isPending));
  const { previous } = found.bases;
  const kept = [...(list.data ?? []), ...(wide.data ?? [])].find((s) => s.id === previous);
  return {
    bases: pending ? {} : found.bases,
    jumped: found.jumped,
    kept: found.jumped ? kept : undefined,
    pending,
  };
}

/** A snapshot was folded since its header loaded: read the headers again, once per refusal. */
export function useReloadFolded(siteId: string, error: unknown) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!isFoldedError(error)) return;
    void qc.invalidateQueries({ queryKey: ["snapshots", siteId] });
    void qc.invalidateQueries({ queryKey: ["snapshot", siteId] });
  }, [qc, siteId, error]);
}
