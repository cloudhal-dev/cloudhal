/**
 * An editor's document through its live room (RFC-0058 §4, phase C6a): while the site is at
 * `coordination` and the person may edit, the node's live fields go up as `fieldSet`
 * (`live-fields.ts`) and a page's sections as `patch` (`live-page.ts`), and what others change comes
 * down into the editor (a reader's too). Below `coordination` or without a room nothing changes:
 * the editor saves over REST as before (`editing` is false, `merge`, `dirty` and `prepare` pass
 * through).
 *
 * While editing live the editor's REST save carries only what live does not: `prepare` waits for
 * what is on its way, then writes the parts live owns (`liveKeys`) as stored now, under the stored
 * `rev`, so the save neither undoes the room's values nor fails on a checkpoint's `rev`.
 */
import type { LiveFrame, Page } from "@cloudhal/core-contracts";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { liveAtLeast } from "./api/live.ts";
import { type FieldConflict, FieldSync, type SyncState } from "./live-fields.ts";
import { PageSync, type PatchRefusal } from "./live-page.ts";
import type { LiveRoomState } from "./use-live.ts";
import { isDirty } from "./util.ts";

/** How long a REST save waits for live changes on their way. */
const SETTLE_MS = 5_000;
/** A failed reload after `welcome` joins again after this long. */
const RETRY_MS = 2_000;

export interface LiveDocSpec<N extends { rev: number }> {
  room: LiveRoomState;
  /** The person's actor id. */
  self: string | undefined;
  draft: N | undefined;
  setDraft: Dispatch<SetStateAction<N | undefined>>;
  /** The person may change the node now (not read-only, not locked). */
  canEdit: boolean;
  /** The node's live fields by path. */
  values: (node: N) => Record<string, unknown>;
  /** `node` with live values written in (`null` clears one). */
  write: (node: N, values: Record<string, unknown>) => N;
  /** The node's parts live owns: kept from the editor over a stored copy, left out of `dirty`. */
  liveKeys: readonly (keyof N & string)[];
  /** A value the editor holds back for now (it would be refused). */
  hold?: (field: string, value: unknown) => boolean;
  /** The node as stored. */
  fetch: () => Promise<N>;
  /** A page: its sections go through patches. */
  sections?: boolean;
  /** A write outside the room changed the node (`changed`). */
  onOutside?: () => void;
}

export interface LiveDoc<N> {
  /** Changes go through the room (else the editor saves over REST as before). */
  editing: boolean;
  /** `saving` while changes are on their way, `saved` once the room stored the person's. */
  state: SyncState;
  conflicts: readonly FieldConflict[];
  /** Why the room refused a field's value, while the editor shows it. */
  refusal: (field: string) => string | undefined;
  patchRefusals: readonly PatchRefusal[];
  keepMine: (field: string) => void;
  useTheirs: (field: string) => void;
  dismiss: (id: string) => void;
  /** A stored copy as the editor should show it: with live's parts from `draft` while live. */
  merge: (stored: N, draft: N | undefined) => N;
  /** Whether the editor has changes a REST save would carry. */
  dirty: (draft: N | undefined, stored: N | undefined) => boolean;
  /** The REST save's body (see the module comment). */
  prepare: (node: N) => Promise<N>;
}

interface Syncs {
  fields: FieldSync;
  page: PageSync | undefined;
  /** A `welcome` came (its reload is newer than the editor's first load). */
  welcomed: () => boolean;
}

const LIVE = new Set(["live", "reconnecting", "offline"]);

function omit<N>(node: N | undefined, keys: readonly string[]): unknown {
  if (node === undefined) return undefined;
  const out = { ...(node as Record<string, unknown>) };
  for (const k of keys) delete out[k];
  return out;
}

const pick = <N>(node: N, keys: readonly string[]): Partial<N> =>
  Object.fromEntries(keys.map((k) => [k, (node as Record<string, unknown>)[k]])) as Partial<N>;

async function until(done: () => boolean, ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (!done() && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
}

export function useLiveDoc<N extends { rev: number }>(spec: LiveDocSpec<N>): LiveDoc<N> {
  const { room } = spec;
  // The room carries the document's live parts (others' changes arrive even to a reader)…
  const tracking = liveAtLeast(room.level, "coordination") && LIVE.has(room.status);
  // …and the person's own go up through it.
  const editing = tracking && spec.canEdit && room.access === "edit";
  const ref = useRef({ spec, editing, tracking });
  ref.current = { spec, editing, tracking };
  const [syncs, setSyncs] = useState<Syncs>();
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const { onDoc } = room;

  // The syncs hear the room from the start (its `welcome` may come before the node loads).
  useEffect(() => {
    const at = () => ref.current.spec;
    const send = (frame: { kind: string } & Record<string, unknown>) =>
      ref.current.editing && at().room.send(frame);
    const fields = new FieldSync({
      send,
      self: () => at().self,
      apply: (values) => at().setDraft((d) => d && at().write(d, values)),
      changed: bump,
      hold: (field, value) => at().hold?.(field, value) ?? false,
    });
    const page = at().sections
      ? new PageSync({
          send,
          apply: (sections) => at().setDraft((d) => d && { ...d, sections }),
          fields: (values, actor) => fields.external(values, actor),
          resync: () => at().room.resync(),
          changed: bump,
        })
      : undefined;
    let welcomes = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const reload = (n: number) =>
      at()
        .fetch()
        .then((stored) => {
          if (n !== welcomes) return;
          fields.load(at().values(stored));
          page?.stored(stored as unknown as Page);
        })
        .catch(() => {
          retry = setTimeout(() => at().room.resync(), RETRY_MS);
        });
    const off = onDoc((frame: LiveFrame) => {
      if (frame.kind === "welcome") void reload(++welcomes);
      if (frame.kind === "changed") at().onOutside?.();
      const a = fields.receive(frame);
      const b = page?.receive(frame) ?? false;
      return a || b;
    });
    setSyncs({ fields, page, welcomed: () => welcomes > 0 });
    return () => {
      off();
      if (retry !== undefined) clearTimeout(retry);
      fields.stop();
      page?.stop();
      setSyncs(undefined);
    };
  }, [onDoc]);

  // The node as the editor loaded it, then its changes as they happen.
  const loaded = useRef<Syncs | undefined>(undefined);
  useEffect(() => {
    const draft = ref.current.spec.draft;
    if (!syncs || draft === undefined) return;
    if (loaded.current !== syncs) {
      loaded.current = syncs;
      // A reload after `welcome` is newer than what the editor loaded before it.
      if (!syncs.welcomed()) syncs.fields.load(ref.current.spec.values(draft));
      syncs.page?.load(draft as unknown as Page);
    }
    syncs.fields.edit(ref.current.spec.values(draft));
    syncs.page?.edit(draft as unknown as Page);
  }, [syncs, spec.draft]);

  // Gone live, or editable again: what waits goes up.
  useEffect(() => {
    if (!syncs || !editing) return;
    syncs.fields.kick();
    syncs.page?.kick();
  }, [syncs, editing]);

  const merge = useCallback(
    (stored: N, draft: N | undefined): N =>
      ref.current.tracking && draft
        ? { ...stored, ...pick(draft, ref.current.spec.liveKeys) }
        : stored,
    [],
  );
  const dirty = useCallback(
    (draft: N | undefined, stored: N | undefined) =>
      ref.current.tracking
        ? isDirty(omit(draft, ref.current.spec.liveKeys), omit(stored, ref.current.spec.liveKeys))
        : isDirty(draft, stored),
    [],
  );
  const prepare = useCallback(
    async (node: N): Promise<N> => {
      if (!ref.current.editing || !syncs) return node;
      await syncs.fields.settled(SETTLE_MS);
      await until(() => !syncs.page?.pending, SETTLE_MS);
      const fresh = await ref.current.spec.fetch();
      return { ...node, ...pick(fresh, ref.current.spec.liveKeys), rev: fresh.rev };
    },
    [syncs],
  );

  const fields = syncs?.fields;
  const page = syncs?.page;
  const state: SyncState = !editing
    ? "idle"
    : page?.pending || fields?.state === "saving"
      ? "saving"
      : fields?.state === "saved" || page?.touched
        ? "saved"
        : "idle";
  return {
    editing,
    state,
    conflicts: editing ? (fields?.conflicts ?? []) : [],
    refusal: (field: string) => (editing ? fields?.refusal(field) : undefined),
    patchRefusals: editing ? (page?.refusals ?? []) : [],
    keepMine: (field: string) => fields?.keepMine(field),
    useTheirs: (field: string) => fields?.useTheirs(field),
    dismiss: (id: string) => page?.dismiss(id),
    merge,
    dirty,
    prepare,
  };
}
