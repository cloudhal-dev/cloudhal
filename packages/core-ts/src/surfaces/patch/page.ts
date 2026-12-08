/** Patching a page draft (`patch_draft`): JSON Patch, repairs and checks in one step. */
import type { Page } from "@cloudhal/core-contracts";
import { type Allowed, surfaceIssuesWithAllowed } from "../alternatives.ts";
import type { Catalog } from "../catalog/index.ts";
import { CATALOG_MIGRATIONS, type CatalogMigrations } from "../catalog/removed.ts";
import { keptWhenUnconfirmed } from "../catalog/support.ts";
import { sectionUses } from "../catalog/uses.ts";
import { checkPageSurfaces } from "../checks/index.ts";
import {
  closestComponents,
  type IssueReason,
  type NeedsPerson,
  unknownComponent,
} from "../messages.ts";
import { migrateSurface } from "../migrate.ts";
import { repairValue } from "../repair.ts";
import { isObj } from "../shared.ts";
import { applyPatch, PatchError, type PatchOp } from "./json-patch.ts";

// ── patching a page draft ────────────────────────────────────────────────────────────────────

/** What a build may change on a page: its title, sections and SEO (RFC-0020 §6). */
export const PAGE_PATHS = /^\/(?:title|sections|seo)(?:\/|$)/;

export interface PatchResult<T> {
  value: T;
  /** Repairs made to what the operations carried. */
  notes: string[];
}

/**
 * A patched page and the operations as applied, after repairs: on the page as migrated (the stored
 * page itself when nothing needed migrating, `notes` say) they give `value`.
 */
export interface PagePatchResult extends PatchResult<Page> {
  ops: PatchOp[];
}

export interface PatchIssue extends Allowed {
  code: "VALIDATION_FAILED";
  /** JSON Pointer into the page. */
  path: string;
  message: string;
  /** The operation it came from, when known. */
  op?: number;
  /** An unknown component: the nearest names the catalog has, ranked by intent (RFC-0054 §5). */
  alternatives?: string[];
  /** What kind of refusal this is (RFC-0054 §5). */
  reason?: IssueReason;
  /** A refusal only a person can fix: stop retrying and tell them (RFC-0054 §5). */
  needsPerson?: NeedsPerson;
}

export interface PatchOptions {
  /** The migration tables (tests pass their own). */
  readonly tables?: CatalogMigrations;
  /**
   * `import_surface` with another A2UI catalog (RFC-0051 §3's carry-over writers): its components
   * are kept by name, not refused; the store reports the ones the site does not know.
   */
  readonly keepUnknown?: boolean;
  /**
   * A site whose Worker gave the admin no confirmed manifest (`SiteCatalog.unconfirmed`): fresh
   * unknown theme block names are kept, as `checkCatalog` keeps them; primitives stay refused.
   */
  readonly keepUnknownBlocks?: boolean;
}

export class SurfacePatchError extends Error {
  override readonly name = "SurfacePatchError";
  readonly issues: readonly PatchIssue[];
  constructor(issues: readonly PatchIssue[]) {
    super(issues.map((i) => `${i.path || "/"}: ${i.message}`).join("; "));
    this.issues = issues;
  }
}

/**
 * The build pipeline for a page (RFC-0020 §6, steps 2–4): migrate the page's surface and component
 * sections from their stamps (RFC-0051 §5; nothing moves, so the operations' pointers hold), repair
 * what the operations carry, apply them, then check the surfaces they add or change (RFC-0051 §3:
 * what is stored and left alone is never re-checked). Throws `SurfacePatchError` with A2UI-style
 * `VALIDATION_FAILED` issues, which name what fits (`alternatives`, `allowedProps`,
 * `allowedValues`); the caller writes the result through the store (policy, contract, CAS), which
 * keeps the stored form of sections it leaves unchanged.
 */
export function patchPage(
  stored: Page,
  ops: readonly PatchOp[],
  catalog: Catalog,
  options: PatchOptions = {},
): PagePatchResult {
  const tables = options.tables ?? CATALOG_MIGRATIONS;
  const notes: string[] = [];
  const page = migratePage(stored, tables, notes);
  const repaired = ops.map((o, i) => {
    if (!isObj(o) || typeof o.path !== "string" || !PAGE_PATHS.test(o.path))
      throw new SurfacePatchError([
        {
          code: "VALIDATION_FAILED",
          path: typeof o?.path === "string" ? o.path : "",
          message: "a build may change /title, /sections and /seo only",
          op: i,
        },
      ]);
    if (typeof o.from === "string" && !PAGE_PATHS.test(o.from))
      throw new SurfacePatchError([
        {
          code: "VALIDATION_FAILED",
          path: o.from,
          message: "from must be under /title, /sections or /seo",
          op: i,
        },
      ]);
    if (!("value" in o)) return o;
    const r = repairValue(o.value, catalog, tables);
    notes.push(...r.notes);
    return { ...o, value: r.value };
  });
  let value: Page | undefined;
  // An add into a children list past its end (models count ahead) becomes an append.
  for (let tries = 0; value === undefined; tries++) {
    try {
      value = applyPatch(page, repaired);
    } catch (e) {
      if (!(e instanceof PatchError)) throw e;
      const op = repaired[e.index];
      const appended = op?.path.replace(/\/children\/\d+$/, "/children/-");
      if (
        e.message.endsWith(": index out of range") &&
        op?.op === "add" &&
        appended !== op.path &&
        tries < repaired.length
      ) {
        notes.push(`${op.path} is past the end of its children; appended`);
        repaired[e.index] = { ...op, path: appended as string };
        continue;
      }
      throw new SurfacePatchError([
        { code: "VALIDATION_FAILED", path: e.path, message: e.message, op: e.index },
      ]);
    }
  }
  // A build changes the page's parts, never its shape: it keeps a title and a list of sections.
  if (!Array.isArray(value.sections) || typeof value.title !== "string")
    throw new SurfacePatchError([
      {
        code: "VALIDATION_FAILED",
        path: Array.isArray(value.sections) ? "/title" : "/sections",
        message: "the page keeps its title and its list of sections; change what is inside them",
        op: 0,
      },
    ]);
  const { uses, changed } = sectionUses(value.sections, page.sections);
  const checked = checkPageSurfaces(value.sections, catalog, changed);
  const issues = surfaceIssuesWithAllowed(value.sections, catalog, checked).map(
    (i): PatchIssue => ({ code: "VALIDATION_FAILED", ...i }),
  );
  // A build may not write components the catalog lacks: the store keeps stored ones (and those a
  // carry-over writer brings), but a model writing one now has made a mistake.
  for (const u of options.keepUnknown ? [] : uses) {
    if (u.kind !== "component" || !u.fresh || catalog.get(u.name)) continue;
    if (options.keepUnknownBlocks && keptWhenUnconfirmed(u.name)) continue;
    issues.push({
      code: "VALIDATION_FAILED",
      path: u.path,
      message: unknownComponent(u.name, catalog),
      alternatives: closestComponents(u.name, catalog),
      reason: "unknown_component",
    });
  }
  if (issues.length) throw new SurfacePatchError(issues);
  return { value, notes, ops: repaired };
}

/** The page with its surface and component sections migrated; the same page when none moved. */
function migratePage(page: Page, tables: CatalogMigrations, notes: string[]): Page {
  let moved = false;
  const sections = page.sections.map((s) => {
    if (s.kind !== "surface" && s.kind !== "component") return s;
    const m = migrateSurface(s, undefined, tables);
    if (m.notes.length === 0) return s;
    moved = true;
    notes.push(...m.notes);
    return m.section;
  });
  return moved ? { ...page, sections } : page;
}
