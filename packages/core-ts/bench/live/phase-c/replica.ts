/**
 * A person's copy of the page in phase C's gate: the page as seeded, with every committed change
 * the room sends applied in the order it arrives (`pagePatched` ops, `fieldDelta` values), as
 * Studio's confirmed state is. It keeps what it saw, so the gate can count each commit per copy
 * (exactly once) and read every field change in the room's order.
 */
import type { Page } from "@cloudhal/core-contracts";
import { applyPatch, type PatchOp } from "../../../src/surfaces/patch/json-patch.ts";
import type { GateField } from "./page.ts";
import type { GateFrame } from "./target.ts";

/** A field change as a `fieldDelta` carried it. */
export interface SeenFieldChange {
  field: string;
  value: unknown;
  hash: string;
  actorId: string;
  /** The room's clock (`at`), ms. */
  at: number;
}

/** A committed page patch as a `pagePatched` carried it. */
export interface SeenPatch {
  rev: number;
  actorId: string;
  batchId?: string;
  ops: PatchOp[];
}

export class Replica {
  page: Page;
  /** The version of the last `pagePatched` (or the `welcome`'s). */
  version = 0;
  readonly patches: SeenPatch[] = [];
  readonly fields: SeenFieldChange[] = [];
  readonly failures: string[] = [];
  #welcomed = false;

  readonly name: string;

  constructor(name: string, page: Page) {
    this.name = name;
    this.page = structuredClone(page);
  }

  get welcomed(): boolean {
    return this.#welcomed;
  }

  apply(frame: GateFrame): void {
    if (frame.kind === "welcome" && !this.#welcomed) {
      this.#welcomed = true;
      this.version = Number(frame.version ?? 0);
      if (this.version !== 0)
        this.failures.push(`${this.name}: joined at version ${this.version}, not the seed's 0`);
      return;
    }
    if (frame.kind === "pagePatched") this.#patched(frame);
    else if (frame.kind === "fieldDelta") this.#fieldDelta(frame);
  }

  #patched(frame: GateFrame): void {
    const rev = Number(frame.rev);
    if (!(rev > this.version))
      this.failures.push(`${this.name}: pagePatched rev ${rev} after version ${this.version}`);
    this.version = Math.max(this.version, rev);
    const ops = frame.ops as PatchOp[];
    const actor = frame.actor as { id: string };
    this.patches.push({
      rev,
      actorId: actor.id,
      ops,
      ...(typeof frame.batchId === "string" ? { batchId: frame.batchId } : {}),
    });
    try {
      this.page = applyPatch(this.page, ops) as Page;
    } catch (e) {
      this.failures.push(`${this.name}: pagePatched ${rev} does not apply: ${String(e)}`);
    }
  }

  #fieldDelta(frame: GateFrame): void {
    for (const c of frame.fields as {
      field: string;
      value: unknown;
      hash: string;
      actor: { id: string };
      at: string;
    }[]) {
      this.fields.push({
        field: c.field,
        value: c.value,
        hash: c.hash,
        actorId: c.actor.id,
        at: Date.parse(c.at),
      });
      this.#setField(c.field, c.value);
    }
  }

  #setField(field: string, value: unknown): void {
    if (field === "title") this.page = { ...this.page, title: String(value) };
    else if (field === "seo.description") {
      const seo = { ...(this.page.seo ?? {}) } as Record<string, unknown>;
      if (value === null) delete seo.description;
      else seo.description = value;
      this.page = { ...this.page, seo: seo as NonNullable<Page["seo"]> };
    } else this.failures.push(`${this.name}: a fieldDelta for ${field}, which nobody set`);
  }

  /** The field's value as this copy holds it. */
  field(field: GateField): unknown {
    return field === "title" ? this.page.title : (this.page.seo?.description ?? null);
  }
}
