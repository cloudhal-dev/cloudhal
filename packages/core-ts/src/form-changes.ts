/**
 * RFC-0053 §6 "Human publish in every mode": the Forms a publish would add or change, read from
 * the nodes on both sides of a diff. The publish gate (MCP), the REST publish, the approval check
 * and a release's risk compare them: any change waits for a person who holds `forms:write`, in
 * every mode, `bypass` included.
 */
import type { ContentEntry, FormRef, NodeRef, Page, Site } from "@cloudhal/core-contracts";
import type { SiteNode } from "./nodes.ts";
import type { SnapshotDiff } from "./store/types.ts";
import type { SiteGraphStore } from "./store.ts";
import {
  changedForms,
  type FormInfo,
  type FormSource,
  nodeForms,
} from "./surfaces/form-signature.ts";

/** A Form a publish adds or changes, with the node holding it. */
export interface FormChange extends FormInfo {
  readonly node: { readonly id: string; readonly kind: string };
}

/** Where a node keeps what may hold Forms. */
export function formSourceOf(kind: string, node: SiteNode | undefined): FormSource {
  if (!node) return {};
  if (kind === "page") return { sections: (node as Page).sections };
  if (kind === "contentEntry") {
    const body = (node as ContentEntry).body;
    return body.format === "markdown" ? { markdown: body.value } : {};
  }
  if (kind === "site") {
    const region = (node as Site).chrome?.footer?.region;
    return region ? { sections: [region] } : {};
  }
  return {};
}

const HOLDS_FORMS = new Set(["page", "contentEntry", "site"]);

type Read = (ref: NodeRef) => Promise<SiteNode | undefined>;

async function changes(
  diff: Pick<SnapshotDiff, "added" | "changed">,
  read: { before: Read; after: Read },
): Promise<FormChange[]> {
  const pairs = [
    ...diff.added.map((after) => ({ before: undefined, after })),
    ...diff.changed,
  ].filter((p) => HOLDS_FORMS.has(p.after.kind));
  const out: FormChange[] = [];
  for (const { before, after } of pairs) {
    const next = formSourceOf(after.kind, await read.after(after));
    if (!next.sections?.length && !next.markdown?.includes("Form")) continue;
    const was = before ? formSourceOf(before.kind, await read.before(before)) : {};
    const node = { id: after.id, kind: after.kind };
    for (const f of changedForms(nodeForms(was), nodeForms(next))) out.push({ ...f, node });
  }
  return out;
}

const fromSnapshot =
  (store: SiteGraphStore, siteId: string): Read =>
  (ref) =>
    store.readSnapshotNode(ref, siteId).catch(() => undefined);

/**
 * The Forms publishing the current state would add or change (`store.pendingChanges(siteId)`):
 * the live versions from the published snapshot, the new ones from the working state.
 */
export function pendingFormChanges(
  store: SiteGraphStore,
  siteId: string,
  diff: Pick<SnapshotDiff, "added" | "changed">,
): Promise<FormChange[]> {
  const current: Read = async (ref) => {
    const node =
      ref.kind === "page"
        ? await store.getPage(ref.id)
        : ref.kind === "contentEntry"
          ? await store.getContentEntry(ref.id)
          : ref.kind === "site"
            ? await store.getSite(ref.id)
            : undefined;
    const owner = node && "siteId" in node ? node.siteId : node?.id;
    return owner === siteId ? node : undefined;
  };
  return changes(diff, { before: fromSnapshot(store, siteId), after: current });
}

/** The Forms a snapshot diff (`store.diffSnapshots`) adds or changes: both sides from snapshots. */
export function snapshotFormChanges(
  store: SiteGraphStore,
  siteId: string,
  diff: Pick<SnapshotDiff, "added" | "changed">,
): Promise<FormChange[]> {
  const read = fromSnapshot(store, siteId);
  return changes(diff, { before: read, after: read });
}

/** The ids of the nodes holding the changes (the `auto`-mode check's `forms`). */
export const formChangeNodes = (changes: readonly FormChange[]): Set<string> =>
  new Set(changes.map((c) => c.node.id));

/** A change's post ref (`FormRef`): its node, and the surface and component of `ref`. */
export function formRefOf(change: FormChange): FormRef {
  const at = change.ref.indexOf(":");
  return {
    nodeId: change.node.id,
    surfaceId: change.ref.slice(0, at),
    componentId: change.ref.slice(at + 1),
  };
}
