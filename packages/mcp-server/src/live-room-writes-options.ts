/**
 * What a runtime gives a live room's writes (`RoomWrites`, RFC-0058 §6a.3): where its op log is
 * kept, how durable an answer is, the store, a clock and its callbacks.
 */
import type { LiveNotice } from "@cloudhal/core-contracts";
import type { SiteGraphStoreOptions } from "@cloudhal/core-ts";
import type { FieldSetInput, FieldSetResult, LoggedOp, OpLogMeta } from "@cloudhal/core-ts/live";
import type { LiveNode } from "./live.ts";

/** Where a room keeps its op log (the Durable Object's storage; nothing on Node). */
export interface OpLogStorage {
  load(): { meta: OpLogMeta; entries: LoggedOp[] } | undefined;
  /** Writes `entries` and `meta`. On a Durable Object the output gate holds every reply until it is durable. */
  save(entries: readonly LoggedOp[], meta: OpLogMeta): void;
  /** Drops the entries up to `meta.checkpointed` and writes `meta`. */
  trim(meta: OpLogMeta): void;
  /**
   * A body room's document at its last stored checkpoint (phase D3), so a room rebuilt from its
   * storage commits its logged steps again on it; `undefined` forgets it.
   */
  saveBody?(kept: KeptBody | undefined): void;
  loadBody?(): KeptBody | undefined;
}

/** A live body's document as a checkpoint stored it (`Node.toJSON()`), at the node's `rev`. */
export interface KeptBody {
  rev: number;
  doc: unknown;
}

/** Nothing kept: the `commit` runtimes' storage. */
export const NO_STORAGE: OpLogStorage = { load: () => undefined, save: () => {}, trim: () => {} };

export interface RoomWritesOptions {
  siteId: string;
  node: LiveNode;
  /** How to open the store (the deployment's options: blocks, catalog support, …). */
  store: SiteGraphStoreOptions;
  storage: OpLogStorage;
  durability: "log" | "commit";
  now?: () => number;
  /** Asks the runtime to call `tick()` at `at` (or earlier). */
  wake: (at: number) => void;
  log?: (line: string) => void;
  /** Tells an actor something about its ops (`save_refused`): the room's coordination routes it. */
  notify?: (actorId: string, notice: LiveNotice) => void;
  /**
   * Field changes or saves wait to be sent (`takeFields`), or a filed page proposal's notice
   * (`takeFiled`, #627): the runtime sends its next batch soon.
   */
  fieldsReady?: () => void;
}

/** A person's field set as the room takes it (the time is the room's). */
export type FieldSetRequest = Omit<FieldSetInput, "now">;

/** What a person's field set came to; `unavailable` when the room could not load its node. */
export type FieldSetAnswer = FieldSetResult | { status: "unavailable"; message: string };
