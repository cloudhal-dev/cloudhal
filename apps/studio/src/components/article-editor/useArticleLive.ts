/**
 * The article editor's live document (RFC-0058 §4, phase C6a): its title, summary and typed fields
 * through the entry's room while the site coordinates (`useLiveDoc`), else nothing changes.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import type { Dispatch, SetStateAction } from "react";
import { api } from "../../lib/api.ts";
import { withoutEmptyItems } from "../../lib/empty-items.ts";
import {
  ENTRY_LIVE_KEYS,
  entryFieldValues,
  holdLiveField,
  writeLiveFields,
} from "../../lib/live-node.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { type LiveDoc, useLiveDoc } from "../../lib/use-live-doc.ts";

export function useArticleLive(o: {
  room: LiveRoomState;
  self: string | undefined;
  siteId: string;
  entryId: string;
  site: Site | undefined;
  draft: ContentEntry | undefined;
  setDraft: Dispatch<SetStateAction<ContentEntry | undefined>>;
  canEdit: boolean;
  onOutside: () => void;
}): LiveDoc<ContentEntry> {
  const { site } = o;
  return useLiveDoc({
    room: o.room,
    self: o.self,
    draft: o.draft,
    setDraft: o.setDraft,
    canEdit: o.canEdit,
    // A repeater's empty item is the editor's until it is filled in (RFC-0045 §1).
    values: (entry) =>
      entryFieldValues(
        withoutEmptyItems(entry, site),
        site?.collections?.[entry.collection]?.fields,
      ),
    write: writeLiveFields,
    liveKeys: ENTRY_LIVE_KEYS,
    hold: holdLiveField,
    fetch: () => api.entries.get(o.siteId, o.entryId),
    onOutside: o.onOutside,
  });
}
