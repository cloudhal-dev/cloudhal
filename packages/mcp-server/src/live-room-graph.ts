/**
 * The store as a live room's ops see it (RFC-0058 §4, §6a.3): the room's current version of its
 * node in place of the stored one, so a tool runs inside the room exactly as it runs outside.
 *
 * - `RoomGraph` is the store with the room's node read back (`getContentEntry`, `getPage`): the
 *   writers' own checks then judge an op against what the room holds, not the last checkpoint.
 * - `roomToolStore` is what the tool's `ToolContext.store` is inside the room. The write of the
 *   room's node is the writer's dry run (`NodeWriteOptions.dryRun`: `checkCatalog`, the Form
 *   check through `withoutFormWrites` when the writer lacks `forms:write`, captions, gates, values,
 *   the body index), and its plan becomes the room's node; nothing reaches the store. A snapshot
 *   is the room's segment snapshot. Any other write is refused: a room only writes its node.
 */
import type { ContentEntry, Page } from "@cloudhal/core-contracts";
import {
  type NodeWriteOptions,
  SiteGraphStore,
  type SiteGraphStoreOptions,
  type SnapshotHeader,
  type SnapshotInput,
  withoutFormWrites,
} from "@cloudhal/core-ts";
import type { RoomWriter } from "@cloudhal/core-ts/live";
import { mapError, type ToolContext, ToolError } from "./common.ts";

/** The node a room holds: an article or a page, at the `rev` of its last checkpoint. */
export type HeldNode = { kind: "entry"; node: ContentEntry } | { kind: "page"; node: Page };

/** The store with the room's node in place of the stored one. */
export class RoomGraph extends SiteGraphStore {
  readonly #held: () => HeldNode | undefined;

  constructor(options: SiteGraphStoreOptions, held: () => HeldNode | undefined) {
    super(options);
    this.#held = held;
  }

  /** A room's graph plans its node's writes and never stores one; the checkpoint names its author. */
  override as(): SiteGraphStore {
    return this;
  }

  override async getContentEntry(id: string): Promise<ContentEntry | undefined> {
    const held = this.#held();
    if (held?.kind === "entry" && held.node.id === id) return structuredClone(held.node);
    return super.getContentEntry(id);
  }

  override async getPage(id: string): Promise<Page | undefined> {
    const held = this.#held();
    if (held?.kind === "page" && held.node.id === id) return structuredClone(held.node);
    return super.getPage(id);
  }
}

/** What the overlay needs of the room for one op. */
export interface RoomOpHooks {
  /** The node as the op sees it now (after its own earlier write, if any). */
  held(): HeldNode;
  /** The op's write planned: the room's node becomes this (at the held `rev`). */
  wrote(next: HeldNode): void;
  /** The segment's snapshot (made on the segment's first write). */
  snapshot(siteId: string, input: SnapshotInput): Promise<SnapshotHeader>;
  /** The writer holds `forms:write`. */
  formsWrite: boolean;
}

/** Store methods that write: refused inside a room except the two below. */
const WRITES =
  /^(create|update|delete|publish|rollback|add|remove|set|rename|merge|retire|restore|purge|import|move|mark)/;

const outside = (what: string) =>
  new ToolError("invalid", `${what} cannot be written by a call sequenced in a live room`);

/** The `ToolContext.store` of an op the room runs (see the module comment). */
export function roomToolStore(graph: RoomGraph, hooks: RoomOpHooks): SiteGraphStore {
  const writer = hooks.formsWrite ? graph : withoutFormWrites(graph);
  const updateEntry = async (entry: ContentEntry, options: NodeWriteOptions = {}) => {
    const held = hooks.held();
    if (held.kind !== "entry" || held.node.id !== entry.id) throw outside(`entry ${entry.id}`);
    const planned = await writer.updateContentEntry(entry, { ...options, dryRun: true });
    const node: ContentEntry = { ...planned, rev: held.node.rev };
    hooks.wrote({ kind: "entry", node });
    return structuredClone(node);
  };
  const updatePage = async (page: Page, options: NodeWriteOptions = {}) => {
    const held = hooks.held();
    if (held.kind !== "page" || held.node.id !== page.id) throw outside(`page ${page.id}`);
    const planned = await writer.updatePage(page, { ...options, dryRun: true });
    const node: Page = { ...planned, rev: held.node.rev };
    hooks.wrote({ kind: "page", node });
    return structuredClone(node);
  };
  // Taken before the op is: refused for an overload it refuses the op (a `ToolError` by then, not
  // the pending snapshot of a stored write, #984).
  const snapshot: RoomOpHooks["snapshot"] = (siteId, input) =>
    hooks.snapshot(siteId, input).catch(mapError);
  const view: SiteGraphStore = new Proxy(graph, {
    get(target, key) {
      if (key === "as") return () => view;
      if (key === "updateContentEntry") return updateEntry;
      if (key === "updatePage") return updatePage;
      if (key === "recordOwn" || key === "recordSave") return snapshot;
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      if (typeof key === "string" && WRITES.test(key))
        return () => Promise.reject(outside(`this change (${key})`));
      return value.bind(target);
    },
  });
  return view;
}

/** The tool context an op runs in: the room's node through `roomToolStore`, as the op's writer. */
export function roomOpContext(
  graph: RoomGraph,
  op: { writer: RoomWriter; client: string },
  hooks: RoomOpHooks,
): ToolContext {
  return {
    store: roomToolStore(graph, hooks),
    principal: {
      actor: op.writer.actor,
      scopes: op.writer.scopes as ToolContext["principal"]["scopes"],
      ...(op.writer.mode ? { mode: op.writer.mode as ToolContext["principal"]["mode"] } : {}),
    },
    client: op.client as ToolContext["client"],
    report: () => {},
  };
}
