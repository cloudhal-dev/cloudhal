/**
 * A whole-page save while the page's room is live (RFC-0058 §4, phase C4b): `PUT
 * /api/sites/:siteId/pages/:pageId` from a client that does not speak the room, and Build chat's
 * steps. Instead of a CAS on the store's `rev` against the room's checkpoints, the save becomes
 * the person's patch: the difference (`pageDiff`, by id) between the checkpoint it read (its
 * `rev`) and what it sends, rebased over what others changed since, checked as that person, and
 * answered once a checkpoint stored it, with the page as stored and its new `rev`, as before.
 *
 * - An old client therefore gets no 409 because others edited; a change that lost to a structural
 *   one (its section or component removed or moved since) is refused as the store refuses a stale
 *   write (409 `conflict`), with the pointers in `details.issues`.
 * - A save based on a `rev` the room never held is the store's: a `rev` newer than the room's
 *   (an outside write the room has not seen) goes to the store as before (`store`), an older one
 *   is refused 409 as the store would. So is a save changing anything but the title, sections
 *   and SEO (`store`: it is an outside write the room reloads after, §5).
 * - The store's refusals keep their shape: the API throws them again (`refusal`).
 */
import type { LiveActor, Page } from "@cloudhal/core-contracts";
import { pageDiff } from "@cloudhal/core-ts/live";
import type { PatchOp } from "@cloudhal/core-ts/surfaces";
import type { PagePatchAnswer, RoomPages } from "./live-room-pages.ts";

/** A whole-page save for the room. */
export interface PageSaveRequest {
  /** The page as the client sends it; its `rev` is the stored version it read. */
  page: Page;
  actor: LiveActor;
  /** The person holds `forms:write`. */
  formsWrite: boolean;
}

/** A store refusal as it crosses to the API, which throws it again. */
export type PageSaveRefusal =
  | {
      kind: "conflict";
      message: string;
      expectedRev: number;
      actualRev: number;
      issues?: unknown[];
    }
  | { kind: "invariant"; code: string; message: string; details: Record<string, unknown> }
  | { kind: "validation"; message: string; errors: unknown[] };

export type PageSaveAnswer =
  /** Stored by a checkpoint (`pending: false`), or applied and waiting for one the store refused. */
  | { status: "saved"; page: Page; pending: boolean }
  /** Not the room's to sequence: the caller writes to the store as before. */
  | { status: "store" }
  | { status: "refused"; refusal: PageSaveRefusal }
  | { status: "unavailable"; message: string };

/** What a save comes to before the room applies it. */
export type SaveDiff =
  | { status: "patch"; version: number; ops: PatchOp[] }
  | { status: "unchanged" }
  | Extract<PageSaveAnswer, { status: "store" | "refused" }>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** A save's body as the room's endpoint takes it (the API checked the person and the page). */
export function parsePageSave(body: unknown): PageSaveRequest | undefined {
  if (!isRecord(body) || !isRecord(body.page) || !isRecord(body.actor)) return undefined;
  const page = body.page;
  if (typeof page.id !== "string" || typeof page.siteId !== "string") return undefined;
  if (!Number.isInteger(page.rev) || !Array.isArray(page.sections)) return undefined;
  if (body.actor.kind !== "human" || typeof body.actor.id !== "string") return undefined;
  if (typeof body.formsWrite !== "boolean") return undefined;
  return {
    page: page as unknown as Page,
    actor: body.actor as unknown as LiveActor,
    formsWrite: body.formsWrite,
  };
}

/** The save as a patch on the room's draft (see the module comment). */
export function saveDiff(pages: RoomPages, held: Page, page: Page): SaveDiff {
  const base = pages.base(page.rev);
  if (!base) {
    if (page.rev > held.rev) return { status: "store" };
    return {
      status: "refused",
      refusal: {
        kind: "conflict",
        message: `page ${page.id}: expected rev ${page.rev} but found ${held.rev}`,
        expectedRev: page.rev,
        actualRev: held.rev,
      },
    };
  }
  const { ops, others } = pageDiff(base.page, page);
  if (others.length) return { status: "store" };
  if (ops.length === 0) return { status: "unchanged" };
  return { status: "patch", version: base.version, ops };
}

/** A refused patch as the store's refusal of the save. */
export function saveRefusal(
  answer: Extract<PagePatchAnswer, { status: "rejected" }>,
  page: Page,
  held: Page,
): PageSaveRefusal {
  const cause = answer.cause as
    | { name?: unknown; code?: unknown; message?: unknown; details?: unknown; errors?: unknown }
    | undefined;
  const message = answer.messages.join("; ") || answer.code;
  if (cause?.name === "InvariantError" && typeof cause.code === "string")
    return {
      kind: "invariant",
      code: cause.code,
      message: String(cause.message ?? message),
      details: isRecord(cause.details) ? cause.details : {},
    };
  if (cause?.name === "ContractValidationError" && Array.isArray(cause.errors))
    return { kind: "validation", message: String(cause.message ?? message), errors: cause.errors };
  if (answer.code === "invalid_surface")
    return {
      kind: "invariant",
      code: "invalid_surface",
      message,
      details: { issues: answer.issues },
    };
  return {
    kind: "conflict",
    message: `page ${page.id}: ${message}`,
    expectedRev: page.rev,
    actualRev: held.rev,
    issues: answer.issues,
  };
}
