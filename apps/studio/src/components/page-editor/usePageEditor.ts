/**
 * The page editor's data: the page and site, the draft, locks and gates, and its mutations. While
 * the site coordinates, the title, SEO and sections go through the page's live room (`doc`,
 * RFC-0058 §4); a save then carries the rest. From `presence` the header's agent chips go where
 * the agent works on the page (`follow`, phase E3), and what changed since the person's last visit
 * in this browser is marked (`changes`, phase E6).
 */
import type { Page } from "@cloudhal/core-contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useT } from "../../i18n/index.tsx";
import { api } from "../../lib/api.ts";
import { holdLiveField, PAGE_LIVE_KEYS, writeLiveFields } from "../../lib/live-node.ts";
import { pageFieldValues } from "../../lib/live-page.ts";
import { cleanSeo } from "../../lib/seo.ts";
import { primaryHostname } from "../../lib/site-settings.ts";
import { useEditorPresence } from "../../lib/use-live.ts";
import { useLiveDoc } from "../../lib/use-live-doc.ts";
import { useBlockTitle, useBlockTypes } from "../BlockSection.tsx";
import { usePreviewVisible } from "../EditorLayout.tsx";
import { useMenuReferences } from "../Menus.tsx";
import { useMarkContext } from "../page-proposals/useMarkContext.ts";
import { usePageProposals } from "../page-proposals/usePageProposals.ts";
import { useToast } from "../Toast.ts";
import { useSavedToast } from "../useLiveSite.ts";
import { useGate, useSelf } from "../useMe.ts";
import { duplicateOf } from "./sections.ts";
import { usePageChanges } from "./usePageChanges.ts";
import { usePageFollow } from "./usePageFollow.ts";

export function usePageEditor(siteId: string, pageId: string) {
  // RFC-0058 §8: the page's live room, for the header's presence and the form's focus.
  const live = useEditorPresence(siteId, "page", pageId);
  const t = useT();
  const blockTypes = useBlockTypes(siteId);
  const blockTitle = useBlockTitle(blockTypes);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const savedToast = useSavedToast();
  const query = useQuery({
    queryKey: ["page", siteId, pageId],
    queryFn: () => api.pages.get(siteId, pageId),
  });
  const site = useQuery({ queryKey: ["site", siteId], queryFn: () => api.sites.get(siteId) });
  const host = primaryHostname(site.data?.domains ?? []);
  const [draft, setDraft] = useState<Page | undefined>();
  const [showErrors, setShowErrors] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  // Menus linking here (RFC-0003): named in the delete dialog, listed in the "In menus" card.
  const menuRefs = useMenuReferences(siteId, { kind: "page", id: pageId });
  const [removeIndex, setRemoveIndex] = useState<number | undefined>();
  const [previewVisible, setPreviewVisible] = usePreviewVisible();
  // A release holds this page (RFC-0008 §6.2): it publishes as pinned, so the form is locked.
  const [locked, setLocked] = useState(false);
  // Pages are structure: Editors and above; others read them (RFC-0005 §2.2, DESIGN.md §2s).
  const readOnlyReason = useGate("pages.write").reason;
  const lockedReason = locked ? t("editor.locked") : undefined;
  const self = useSelf().actorId;
  const doc = useLiveDoc<Page>({
    room: live.room,
    self,
    draft,
    setDraft,
    canEdit: readOnlyReason === undefined && !locked,
    values: pageFieldValues,
    write: writeLiveFields,
    liveKeys: PAGE_LIVE_KEYS,
    hold: holdLiveField,
    fetch: () => api.pages.get(siteId, pageId),
    sections: true,
    // A write outside the room: the stored copy again, unless the person has unsaved changes.
    onOutside: () => !doc.dirty(draft, query.data) && void query.refetch(),
  });
  useEffect(() => {
    if (query.data) setDraft((d) => (query.data ? doc.merge(query.data, d) : d));
  }, [query.data, doc.merge]);
  const dirty = doc.dirty(draft, query.data);
  // RFC-0058 §6 (C6b): agents' page proposals, marked in place and decided per part.
  const proposals = usePageProposals({ siteId, pageId, room: live.room, stored: query.data });
  const marks = useMarkContext({ proposals, room: live.room, stored: query.data, blockTitle });
  const follow = usePageFollow({ room: live.room, sections: draft?.sections });
  const changes = usePageChanges({ siteId, pageId, stored: query.data, state: doc.state });
  const save = useMutation({
    mutationFn: async (page: Page) => api.pages.update(await doc.prepare(cleanSeo(page))),
    onSuccess: async (saved) => {
      setDraft((d) => doc.merge(saved, d));
      setShowErrors(false);
      qc.setQueryData(["page", siteId, pageId], saved);
      await qc.invalidateQueries({ queryKey: ["pages", siteId] });
      savedToast(saved, query.data?.status);
    },
  });
  const duplicate = useMutation({
    mutationFn: (page: Page) =>
      api.pages.create(siteId, duplicateOf(page, t("editor.copyTitle", { title: page.title }))),
    onSuccess: async ({ page }) => {
      await qc.invalidateQueries({ queryKey: ["pages", siteId] });
      await qc.invalidateQueries({ queryKey: ["site", siteId] });
      toast.success(t("editor.duplicated"), page.path);
      await navigate({ to: "/sites/$siteId/pages/$pageId", params: { siteId, pageId: page.id } });
    },
  });
  const remove = useMutation({
    mutationFn: (page: Page) => api.pages.remove(page),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["pages", siteId] });
      await qc.invalidateQueries({ queryKey: ["site", siteId] });
      await navigate({ to: "/sites/$siteId/pages", params: { siteId } });
    },
  });
  return {
    live,
    doc,
    self,
    blockTypes,
    blockTitle,
    toast,
    query,
    site,
    host,
    draft,
    setDraft,
    showErrors,
    setShowErrors,
    publishOpen,
    setPublishOpen,
    deleteOpen,
    setDeleteOpen,
    menuRefs,
    removeIndex,
    setRemoveIndex,
    previewVisible,
    setPreviewVisible,
    locked,
    setLocked,
    dirty,
    readOnlyReason,
    lockedReason,
    save,
    duplicate,
    remove,
    proposals,
    marks,
    follow,
    changes,
  };
}

export type PageEditorState = ReturnType<typeof usePageEditor>;
