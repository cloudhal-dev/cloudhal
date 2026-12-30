/**
 * What a caller learns when D1 refuses work because it is overloaded (#984): one wait and one
 * sentence for REST (503) and MCP (`overloaded`), and the answer of a write that landed when only
 * the snapshot after it was refused. Nothing is tried again here: more load is what D1 refuses.
 */
import { isD1Overloaded } from "@cloudhal/storage";

/** How long to wait: D1 counts what a database used within a 10 second window. */
export const OVERLOAD_WAIT_SECONDS = 10;

/** D1 does not say whether a write it refused was applied, so this does not either. */
export const OVERLOAD_MESSAGE = `The database is overloaded and refused this request. Wait ${OVERLOAD_WAIT_SECONDS} seconds before the next one. If the request changes something, the change may have been stored all the same: read it again before you repeat it.`;

/** In place of the snapshot after a write: the write is stored, its snapshot was refused. */
export interface PendingSnapshot {
  readonly pending: true;
  readonly message: string;
  readonly retryAfterSeconds: number;
  /** Never there: a reader of `snapshot.id` finds none. */
  readonly id?: undefined;
}

const SAVED = `The change is saved: do not repeat it, and go on from the rev in this answer. Only its snapshot is missing, because the database is overloaded; the site's next snapshot includes the change. Wait ${OVERLOAD_WAIT_SECONDS} seconds before the next write.`;

/**
 * The snapshot after a write that is stored already. When D1 refuses it for overload the write
 * must not look failed: its mark (`site_dirty`) stays, so the site's next snapshot carries it.
 */
export async function snapshotOrPending<T>(take: () => Promise<T>): Promise<T | PendingSnapshot> {
  try {
    return await take();
  } catch (error) {
    if (!isD1Overloaded(error)) throw error;
    return { pending: true, message: SAVED, retryAfterSeconds: OVERLOAD_WAIT_SECONDS };
  }
}
