/**
 * A page's sections through its live room (RFC-0058 §4, phase C6a), as the room sequences them
 * (packages/mcp-server `live-room-patch.ts`, `live-room-pages.ts`). Pure apart from its timers;
 * `use-live-doc.ts` drives it. The title and SEO are live fields (`live-fields.ts`), not patches.
 *
 * - **Versions.** The room's draft has a version (`welcome.version`, `pagePatched.rev`). The sync
 *   keeps `base`, the room's draft at `version` as this tab knows it. After each `welcome` it is
 *   built again from the stored page and the room's unsaved draft (the `pagePatched` at the
 *   welcome's version right behind it): `welcome`, then `stored`; frames in between wait.
 * - **Up.** The editor's section changes since what the room holds (`pageDiff` by id) go up as one
 *   `patch {rev, ops, clientId, batchId}` once editing pauses, one batch at a time; batch ids are
 *   `<clientId>:<session>:<n>`, unique per load. A batch with no answer is sent again as it was
 *   (the room answers a batch id it has seen with the answer it gave).
 * - **Down.** Every `pagePatched` applies to `base`. The person's own batch coming back confirms
 *   it; anyone else's is carried into the editor under what the person is changing (`rebaseOps`,
 *   as the room rebases a stale batch). A patch's title or SEO goes to the fields.
 * - **Refused.** A `rejected` answer to the batch on its way is shown on the section its pointer
 *   names, and the batch's changes leave the editor (changes made since stay). `resync` (the
 *   batch was based on a version too old) and `room_unavailable` keep the changes and join again
 *   or send them again.
 */
import type { LiveActor, LiveFrame, LiveIssue, Page, Section } from "@cloudhal/core-contracts";
import {
  applyPatch,
  type PatchOp,
  pageDiff,
  rebaseOps,
  shapeOf,
  structureChanges,
} from "@cloudhal/core-ts/live-page";
import { CLAIM_CODES } from "./live-fields.ts";
import { canonicalJson } from "./live-hash.ts";

/** How long editing pauses before the sections' changes are sent. */
export const PATCH_DEBOUNCE_MS = 400;
/** A batch with no answer after this long is sent again (same batch id). */
export const PATCH_ANSWER_MS = 15_000;
/** The room takes at most this many ops in one `patch`. */
const MAX_OPS = 500;

/** A patch the room refused, shown on its section (`sectionId`; empty: the page). */
export interface PatchRefusal {
  id: string;
  sectionId: string;
  pointer?: string;
  code: string;
}

export interface PageSyncHost {
  send(frame: { kind: string } & Record<string, unknown>): boolean;
  /** Writes sections into the editor (its title, SEO and the rest stay). */
  apply(sections: Section[]): void;
  /** A patch set the title or SEO (an agent's `patch_draft`): the fields take them. */
  fields(values: Record<string, unknown>, actor: LiveActor): void;
  /** The tab lost track of the room's draft: join again. */
  resync(): void;
  changed(): void;
}

interface InFlight {
  frame: { kind: "patch"; rev: number; ops: PatchOp[]; clientId: string; batchId: string };
  /** The room's draft the ops were written against, and with them applied. */
  from: Page;
  to: Page;
}

/** One random id part: `[a-z0-9]`, as a batch id's pattern takes. */
const token = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
};

/** This load of Studio: the middle of every batch id. */
const SESSION = token();

const SEO_KEYS = ["title", "description", "noindex", "canonical", "ogImage"] as const;

/** A page's live fields (title and SEO by part), as the room names them. */
export function pageFieldValues(page: Pick<Page, "title" | "seo">): Record<string, unknown> {
  const out: Record<string, unknown> = { title: page.title };
  const seo = (page.seo ?? {}) as Record<string, unknown>;
  for (const key of SEO_KEYS) out[`seo.${key}`] = seo[key] ?? null;
  return out;
}

const sectionOps = (ops: readonly PatchOp[]): PatchOp[] =>
  ops.filter((op) => op.path === "/sections" || op.path.startsWith("/sections/"));

const SECTION = /^\/sections\/(\d{1,4})(?:\/|$)/;

/** The id of the section a pointer names in `page`. */
function sectionAt(page: Page, pointer: string | undefined): string | undefined {
  const m = pointer ? SECTION.exec(pointer) : null;
  return m ? page.sections[Number(m[1])]?.id : undefined;
}

const hasDuplicateIds = (page: Page): boolean =>
  new Set(page.sections.map((s) => s.id)).size !== page.sections.length;

/** `ops`, written against `from`, carried onto `to` by id; `undefined` when they cannot be. */
export function carry(ops: readonly PatchOp[], from: Page, to: Page): Page | undefined {
  if (ops.length === 0) return to;
  const theirs = shapeOf(from);
  const ours = shapeOf(to);
  const rebased = rebaseOps({ ops, theirs, ours, changes: structureChanges(theirs, ours) });
  if (!rebased.ok) return undefined;
  try {
    return applyPatch(to, rebased.ops);
  } catch {
    return undefined;
  }
}

export class PageSync {
  readonly #host: PageSyncHost;
  readonly #clientId = token();
  /** The room's draft at `version`; before the first `welcome` is built, the page as loaded. */
  #base: Page | undefined;
  #version: number | undefined;
  #draft: Page | undefined;
  #inflight: InFlight | undefined;
  /** After a `welcome`, until the stored page comes: its version and the frames meanwhile. */
  #waiting: { version: number | undefined; frames: LiveFrame[] } | undefined;
  #n = 0;
  #refusals: PatchRefusal[] = [];
  #touched = false;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #answer: ReturnType<typeof setTimeout> | undefined;
  #stopped = false;

  constructor(host: PageSyncHost) {
    this.#host = host;
  }

  /** The page as the editor loaded it, until a `welcome` gives the room's draft. */
  load(page: Page): void {
    if (this.#version !== undefined || this.#waiting) return;
    this.#base = page;
    this.#draft ??= page;
  }

  /** The editor's page after a change: the sections' changes go up once editing pauses. */
  edit(page: Page): void {
    this.#draft = page;
    this.#schedule(PATCH_DEBOUNCE_MS);
  }

  /** Sends what waits (the editor may send now). */
  kick(): void {
    this.#schedule(0);
  }

  /** A document frame; true when it is a refusal of this tab's batch, shown on its section. */
  receive(frame: LiveFrame): boolean {
    if (frame.kind === "welcome") {
      this.#waiting = { version: frame.version, frames: [] };
      this.#clearTimers();
      return false;
    }
    if (this.#waiting && (frame.kind === "pagePatched" || frame.kind === "rejected")) {
      this.#waiting.frames.push(frame);
      return frame.kind === "rejected" && this.#isRefusal(frame.code, frame.issues);
    }
    if (frame.kind === "pagePatched") this.#patched(frame);
    else if (frame.kind === "rejected" && this.#isRefusal(frame.code, frame.issues)) {
      this.#rejected(frame.code, frame.issues);
      return true;
    } else if (frame.kind === "notice" && frame.code === "slow_down" && this.#inflight) {
      const wait = typeof frame.retryAfterMs === "number" ? frame.retryAfterMs : 1000;
      this.#resendIn(wait);
    }
    return false;
  }

  /** The page as stored, fetched after the last `welcome`: the room's draft is built again. */
  stored(page: Page): void {
    const waiting = this.#waiting;
    if (!waiting) return;
    this.#waiting = undefined;
    const before = this.#optimistic() ?? this.#draft ?? page;
    const unsaved = waiting.frames.find(
      (f) => f.kind === "pagePatched" && f.rev === waiting.version,
    );
    let base = page;
    if (unsaved?.kind === "pagePatched") {
      try {
        base = applyPatch(page, unsaved.ops as PatchOp[]);
      } catch {
        this.#host.resync();
        return;
      }
    }
    if (hasDuplicateIds(base)) {
      this.#host.resync();
      return;
    }
    this.#base = base;
    this.#version = waiting.version;
    // A batch on its way is sent again as it was: the room answers a batch it has seen once.
    if (this.#inflight) {
      this.#inflight.to = carry(this.#inflight.frame.ops, this.#inflight.from, base) ?? base;
      this.#resendIn(0);
    }
    this.#rebuild(before);
    for (const f of waiting.frames) this.receive(f);
    this.#schedule(0);
  }

  /** The room's version this tab knows (`undefined` before the first `welcome` is built). */
  get version(): number | undefined {
    return this.#version;
  }

  /** True while a batch is on its way or changes wait to be sent. */
  get pending(): boolean {
    return this.#inflight !== undefined || this.#localOps().length > 0;
  }

  /** True once this tab sent a batch. */
  get touched(): boolean {
    return this.#touched;
  }

  get refusals(): readonly PatchRefusal[] {
    return this.#refusals;
  }

  dismiss(id: string): void {
    this.#refusals = this.#refusals.filter((r) => r.id !== id);
    this.#host.changed();
  }

  stop(): void {
    this.#stopped = true;
    this.#clearTimers();
  }

  // ── Inside ────────────────────────────────────────────────────────────────────────────────

  /** What the room will hold once the batch on its way lands. */
  #optimistic(): Page | undefined {
    return this.#inflight ? this.#inflight.to : this.#base;
  }

  #localOps(): PatchOp[] {
    const from = this.#optimistic();
    return from && this.#draft ? sectionOps(pageDiff(from, this.#draft).ops) : [];
  }

  /** The editor's own changes since `before`, carried onto what the room holds now. */
  #rebuild(before: Page | undefined): void {
    const now = this.#optimistic();
    if (!before || !now || !this.#draft) return;
    const local = sectionOps(pageDiff(before, this.#draft).ops);
    const next = carry(local, before, now) ?? now;
    if (canonicalJson(next.sections) === canonicalJson(this.#draft.sections)) return;
    this.#draft = { ...this.#draft, sections: next.sections };
    this.#host.apply(next.sections);
  }

  #patched(frame: Extract<LiveFrame, { kind: "pagePatched" }>): void {
    const before = this.#optimistic();
    const own = this.#inflight?.frame.batchId === frame.batchId && frame.batchId !== undefined;
    // Before the room's draft is known (no `welcome` built yet) a patch cannot be placed.
    if (!this.#base || this.#version === undefined) return;
    if (frame.rev > this.#version) {
      const previous = this.#base;
      let next: Page;
      try {
        next = applyPatch(previous, frame.ops as PatchOp[]);
      } catch {
        this.#host.resync();
        return;
      }
      this.#base = next;
      this.#version = frame.rev;
      this.#fieldsOf(previous, next, frame.actor);
    }
    if (own) {
      this.#inflight = undefined;
      if (this.#answer !== undefined) clearTimeout(this.#answer);
      this.#answer = undefined;
    } else if (this.#inflight) {
      const { frame: sent, from } = this.#inflight;
      this.#inflight.to = carry(sent.ops, from, this.#base) ?? this.#base;
    }
    this.#rebuild(before);
    this.#schedule(PATCH_DEBOUNCE_MS);
    this.#host.changed();
  }

  /** A patch's title or SEO, told to the fields. */
  #fieldsOf(previous: Page, next: Page, actor: LiveActor): void {
    const was = pageFieldValues(previous);
    const now = pageFieldValues(next);
    const moved = Object.fromEntries(
      Object.entries(now).filter(([k, v]) => canonicalJson(v) !== canonicalJson(was[k])),
    );
    if (Object.keys(moved).length) this.#host.fields(moved, actor);
  }

  #isRefusal(code: string, issues: readonly LiveIssue[] | undefined): boolean {
    if (!this.#inflight || CLAIM_CODES.has(code)) return false;
    return !(Array.isArray(issues) ? issues : []).some((i) => typeof i.field === "string");
  }

  #rejected(code: string, issues: readonly LiveIssue[] | undefined): void {
    const sent = this.#inflight as InFlight;
    const before = this.#optimistic();
    this.#inflight = undefined;
    if (this.#answer !== undefined) clearTimeout(this.#answer);
    this.#answer = undefined;
    if (code === "resync") {
      this.#host.resync();
      return;
    }
    if (code === "room_unavailable") {
      this.#schedule(5_000);
      this.#host.changed();
      return;
    }
    const list = Array.isArray(issues) && issues.length ? issues : [{ code }];
    for (const issue of list) {
      const pointer = typeof issue.pointer === "string" ? issue.pointer : undefined;
      const sectionId = sectionAt(sent.to, pointer) ?? sectionAt(sent.from, pointer) ?? "";
      this.#refusals = [
        ...this.#refusals.filter((r) => r.sectionId !== sectionId),
        { id: `${sent.frame.batchId}:${sectionId}`, sectionId, pointer, code: issue.code || code },
      ];
    }
    // The refused batch's changes leave the editor; what the person changed since stays.
    this.#rebuild(before);
    this.#schedule(PATCH_DEBOUNCE_MS);
    this.#host.changed();
  }

  #schedule(ms: number): void {
    if (this.#stopped) return;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#flush();
    }, ms);
  }

  #flush(): void {
    const base = this.#base;
    if (this.#stopped || this.#waiting || this.#inflight || this.#version === undefined) return;
    const ops = this.#localOps().slice(0, MAX_OPS);
    if (!base || ops.length === 0) {
      this.#host.changed();
      return;
    }
    let to: Page;
    try {
      to = applyPatch(base, ops);
    } catch {
      this.#host.resync();
      return;
    }
    const batchId = `${this.#clientId}:${SESSION}:${++this.#n}`;
    const frame = {
      kind: "patch" as const,
      rev: this.#version,
      ops,
      clientId: this.#clientId,
      batchId,
    };
    if (!this.#host.send(frame)) {
      this.#host.changed();
      return;
    }
    this.#inflight = { frame, from: base, to };
    this.#touched = true;
    this.#resendIn(PATCH_ANSWER_MS);
    this.#host.changed();
  }

  /** Sends the batch on its way again after `ms` (the room answers it once). */
  #resendIn(ms: number): void {
    if (this.#answer !== undefined) clearTimeout(this.#answer);
    this.#answer = setTimeout(() => {
      this.#answer = undefined;
      const sent = this.#inflight;
      if (!sent || this.#stopped || this.#waiting) return;
      this.#host.send(sent.frame);
      this.#resendIn(PATCH_ANSWER_MS);
    }, ms);
  }

  #clearTimers(): void {
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    if (this.#answer !== undefined) clearTimeout(this.#answer);
    this.#timer = undefined;
    this.#answer = undefined;
  }
}
