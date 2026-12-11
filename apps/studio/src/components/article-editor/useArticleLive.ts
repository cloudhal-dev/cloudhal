/**
 * The article editor's live document (RFC-0058 §4, phase C6a): its title, summary and typed fields
 * through the entry's room while the site coordinates (`useLiveDoc`), else nothing changes. At
 * `bodies` (phase D5) the body goes through the room as well (`useArticleBody`): it is then one of
 * the parts a REST save leaves as stored, and the editor's "Saving…" and "Saved" cover it too.
 * From `presence` (phase E2) it also carries Follow (`useFollow`) for the header and the body.
 */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import type { Dispatch, SetStateAction } from "react";
import { api } from "../../lib/api.ts";
import { withoutEmptyItems } from "../../lib/empty-items.ts";
import type { SyncState } from "../../lib/live-fields.ts";
import {
  ENTRY_BODY_LIVE_KEYS,
  ENTRY_LIVE_KEYS,
  entryFieldValues,
  holdLiveField,
  writeLiveFields,
} from "../../lib/live-node.ts";
import type { LiveRoomState } from "../../lib/use-live.ts";
import { type LiveDoc, useLiveDoc } from "../../lib/use-live-doc.ts";
import { type Follow, useFollow } from "../live/useFollow.ts";
import { type ArticleBody, useArticleBody } from "./useArticleBody.ts";

export interface ArticleLive extends LiveDoc<ContentEntry> {
  body: ArticleBody;
  /** Follow (phase E2): the header's agent chips go where the agent works. */
  follow: Follow;
}

/** Saving while either part is; saved once one is and neither is still saving. */
const both = (a: SyncState, b: SyncState): SyncState =>
  a === "saving" || b === "saving" ? "saving" : a === "saved" || b === "saved" ? "saved" : "idle";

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
}): ArticleLive {
  const { site } = o;
  const body = useArticleBody(o.room, o.canEdit, o.self);
  const doc = useLiveDoc({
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
    liveKeys: body.host ? ENTRY_BODY_LIVE_KEYS : ENTRY_LIVE_KEYS,
    hold: holdLiveField,
    fetch: () => api.entries.get(o.siteId, o.entryId),
    onOutside: o.onOutside,
  });
  const follow = useFollow({
    room: o.room,
    blocks: o.draft?.body.blocks,
    live: body.host !== undefined,
  });
  return {
    ...doc,
    state: both(doc.state, body.state),
    body: { ...body, reveal: follow.reveal, followRef: follow.bodyRef },
    follow,
  };
}
