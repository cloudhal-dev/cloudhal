/**
 * The body authority's limits (RFC-0058 §4, §10), from the contract and the room limits they
 * restate: a `steps` frame holds at most 1,000 steps and 256 KiB, a stored body at most 1,000,000
 * characters (`Body.value`) and 5,000 indexed blocks (RFC-0014 §3).
 */
import { MAX_INDEXED_BLOCKS } from "../../body-index.ts";
import { FRAME_ITEMS, MAX_CLIENT_FRAME_BYTES } from "../../live/limits.ts";

/** Steps in one batch (`LiveStepsFrame.steps.maxItems`). */
export const MAX_BATCH_STEPS = FRAME_ITEMS;
/** Bytes of one `steps` frame (§10), measured before it is read. */
export const MAX_BATCH_BYTES = MAX_CLIENT_FRAME_BYTES;
/** What a `steps` frame holds besides its steps: kind, version, client and batch ids. */
export const BATCH_ENVELOPE_BYTES = 1_024;
/** A body's markdown, in characters (`Body.value.maxLength`). */
export const BODY_MAX_CHARS = 1_000_000;
/** A body's top-level blocks (§10: the room document's cap). */
export const BODY_MAX_BLOCKS = MAX_INDEXED_BLOCKS;
/** Refusals in a row after which a client's next batch is served first (§4). */
export const REFUSAL_STREAK = 3;
/** Clients whose refusal streak the authority remembers. */
export const STREAKS_KEPT = 4_096;
/** Answers the authority remembers for retried batches (§9). */
export const ANSWERS_KEPT = 4_096;
/** Committed steps kept for rebasing stale batches; older ones resync. */
export const STEPS_KEPT = 10_000;

/**
 * Where a new count of a body's versions starts (`LiveBodyVersion`): a room that builds its
 * authority from the store (a first join, a wake, a restart; phase D3) counts from the clock in
 * 1/64 ms. An earlier copy of the room would have had to commit 64,000 steps a second to reach it,
 * so a client of that copy is never mistaken for one of this: it is behind the new count and
 * resyncs (`too_old`), and the steps it holds are never read against another history.
 */
export const freshBodyVersion = (now: number): number => Math.max(0, Math.floor(now)) * 64;
