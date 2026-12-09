/**
 * RFC-0058 §4's recovery revision (phase D3b): when the store has refused a live body's checkpoints
 * for an hour, the room writes its document anyway, so nothing people typed lives only in the
 * room's memory or op log. It is the entry writer's own write (`EntryEngine.write`): one CAS on
 * the `rev` the room last committed, in one atomic `batch()` with the room's audit rows
 * (`anchored`, hard rule 4), the block index the room sent (`keepIndex`).
 *
 * - **Skipped:** the body's content checks, the ones that refuse checkpoints a room accepted step
 *   by step (`checkEntryBody` → `checkCatalog`: catalog names, directive props, a video's captions,
 *   a Form change without `forms:write`). The room ran them per batch under each sender
 *   (`bodyOpChecker`); a checkpoint is refused when the answer changed since (the site's manifest
 *   came, a block type went), and a person must then fix the body, not lose it.
 * - **Kept:** what keeps the row and its neighbours whole: the contract (`assertValid`, so
 *   `Body.value` stays within 1,000,000 characters), the body's block cap (5,000 indexed blocks,
 *   §10: a body without an index is refused `too_large`), CAS, release holds, typed fields, terms,
 *   asset and entry references, translation links, time gates and paths. A recovery refused by
 *   one of these is the editors' to fix, as any refused checkpoint is.
 *
 * **Only the live room writes one.** The grant is a module-private symbol on the write's options,
 * so options that came over REST or MCP (JSON) cannot carry it, and `writeRecoveryRevision` is
 * exported only from `@cloudhal/core-ts/live`; `test/recovery-write.test.ts` pins its one caller
 * (`@cloudhal/mcp-server`'s `live-room-checkpoint.ts`).
 */
import type { Body, ContentEntry } from "@cloudhal/core-contracts";
import type { SqlStatement } from "@cloudhal/storage";
import type { BlockWriter } from "../body-index.ts";
import { InvariantError } from "../errors.ts";
import type { NodeWriteOptions } from "./types.ts";

const RECOVERY = Symbol("cloudhal.liveRecovery");

/** A recovery revision's options: the room's provenance and its audit rows. */
export interface RecoveryWriteOptions {
  readonly writer: BlockWriter;
  readonly anchored: (hash: string) => SqlStatement[];
}

/** The writer of entries (`SiteGraphStore` is one). */
export interface RecoveryWriter {
  updateContentEntry(entry: ContentEntry, options?: NodeWriteOptions): Promise<ContentEntry>;
}

/** True for the live room's recovery revision (see the module comment). */
export function isRecoveryWrite(options: NodeWriteOptions): boolean {
  return (options as { readonly [RECOVERY]?: unknown })[RECOVERY] === true;
}

/**
 * Writes `entry` (its markdown body as the live room holds it, with the room's block index) as a
 * recovery revision. Throws `ConflictError` on a stale `rev`, `InvariantError` on what it keeps.
 * Another body format has no checks to skip: it is written as any update.
 */
export function writeRecoveryRevision(
  store: RecoveryWriter,
  entry: ContentEntry,
  options: RecoveryWriteOptions,
): Promise<ContentEntry> {
  const grant = { [RECOVERY]: true } as NodeWriteOptions;
  return store.updateContentEntry(entry, {
    ...grant,
    keepIndex: true,
    writer: options.writer,
    anchored: options.anchored,
  });
}

/** The caps a recovery revision keeps, on its body as indexed (see the module comment). */
export function assertRecoverable(body: Body): void {
  if (body.format === "markdown" && body.blocks === undefined)
    throw new InvariantError(
      "too_large",
      "a recovery revision holds at most 5,000 blocks; this body has more",
    );
}
