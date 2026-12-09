/**
 * A person's whole-page save while the page's room is live (RFC-0058 §4, phase C4b): `PUT
 * /api/sites/:siteId/pages/:pageId` and Build chat's steps go through the room, which applies the
 * difference from the stored version the client read as that person's patch, sequenced with
 * everyone else's, and answers once a checkpoint stored it (`@cloudhal/mcp-server/live-room`'s
 * `live-room-save.ts`). The answer is the page as stored, as before; a refusal is the store's own
 * (`InvariantError`, a validation error, or a 409 `conflict` whose `details.issues` carry the
 * JSON Pointers a structural change took), so old clients see the shapes they know and get no
 * 409 only because others edited.
 *
 * The room is asked only for a signed-in person on a site at `coordination` whose runtime has
 * rooms that take saves (`LiveRooms.savePage`). Anything else — no room live on the page, a save
 * the room does not sequence (it changes more than the title, sections or SEO, or is based on a
 * `rev` newer than the room's), a room that does not answer — writes to the store as before; the
 * room then reloads after the outside write (§5).
 */
import { ContractValidationError, type Page } from "@cloudhal/core-contracts";
import type { BlockWriter } from "@cloudhal/core-ts";
import {
  ConflictError,
  type InvariantCode,
  InvariantError,
  LiveSettingsStore,
  liveAtLeast,
} from "@cloudhal/core-ts";
import type { PageSaveRefusal } from "@cloudhal/mcp-server/tools";
import type { Context } from "hono";
import type { Env } from "../context.ts";
import { formsWriteOf, personActor } from "./admit.ts";

/** A stale save the room could not rebase (a structural change took its part): 409 `conflict`. */
export class LiveConflictError extends ConflictError {
  readonly issues: readonly unknown[];
  constructor(id: string, refusal: Extract<PageSaveRefusal, { kind: "conflict" }>) {
    super("page", id, refusal.expectedRev, refusal.actualRev);
    this.issues = refusal.issues ?? [];
  }
}

/** The store's refusal, thrown again. */
function refusalError(id: string, refusal: PageSaveRefusal): Error {
  switch (refusal.kind) {
    case "invariant":
      return new InvariantError(refusal.code as InvariantCode, refusal.message, refusal.details);
    case "validation":
      return new ContractValidationError("page", refusal.errors as never);
    default:
      return new LiveConflictError(id, refusal);
  }
}

/**
 * The page as stored through its live room, or `undefined` when the caller writes to the store
 * as before (see the module comment). Throws the store's refusals.
 */
export async function saveInRoom(c: Context<Env>, page: Page): Promise<Page | undefined> {
  const live = c.get("live");
  if (!live?.savePage || c.get("actor")?.kind !== "human" || c.get("principal")?.keyId) return;
  const level = await new LiveSettingsStore(c.get("store").sql).level(page.siteId);
  if (!liveAtLeast(level, "coordination")) return;
  const request = { page, actor: personActor(c), formsWrite: formsWriteOf(c) };
  const answer = await live.savePage(page.siteId, page.id, request).catch(() => undefined);
  if (!answer || answer.status === "store" || answer.status === "unavailable") return;
  if (answer.status === "refused") throw refusalError(page.id, answer.refusal);
  return answer.page;
}

/** A person's page save: through the live room when it takes it, else the store's CAS (C4b). */
export async function savePage(c: Context<Env>, page: Page, writer: BlockWriter): Promise<Page> {
  return (await saveInRoom(c, page)) ?? c.get("store").updatePage(page, { writer });
}
