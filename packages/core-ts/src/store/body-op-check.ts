/**
 * RFC-0058 §4 "Write checks run per op", for live bodies (phase D3): the checks the entry writer
 * runs on a changed markdown body (`checkEntryBody` → `checkCatalog`: a Form change without
 * `forms:write`, directive and fence names against the site's catalog, directive props, a video's
 * captions) as one synchronous function, so a body room's policy can ask it for every batch of
 * steps, under the batch's writer, before the batch commits.
 *
 * It looks only at what the batch changed: the markdown of the blocks it made (`next`) against the
 * blocks it replaced (`before`); a name is fresh when the stored body does not use it. The site's
 * catalog is read once, when the room loads the body (`bodyOpChecker`): a fresh name the held
 * manifest lacks is refused here, where the writer would first ask the site Worker once more. The
 * checkpoint's store write runs the writer's own checks again as the room's backstop.
 */
import { ContractValidationError } from "@cloudhal/core-contracts";
import { InvariantError } from "../errors.ts";
import { createCatalog } from "../surfaces/catalog/index.ts";
import {
  type CatalogHolder,
  keptWhenUnconfirmed,
  type SiteCatalog,
  siteCatalogOf,
} from "../surfaces/catalog/support.ts";
import { judgeUses } from "../surfaces/catalog/verdict.ts";
import { checkCaptions } from "./caption-check.ts";
import { markdownUses } from "./catalog-check.ts";
import { checkFormWrites } from "./form-writes.ts";
import type { UnknownComponents } from "./types.ts";
import { checkBodyDirectives } from "./validation.ts";

/** What one batch changed in a body, as markdown. */
export interface BodyOpChange {
  /** The blocks the batch made, as the codec writes them, joined by blank lines. */
  next: string;
  /** The blocks it replaced, the same way. */
  before: string;
  /** The body as stored (names it uses are not fresh). */
  stored: string;
  /** The writer holds `forms:write` (RFC-0053 §6). */
  formsWrite: boolean;
}

/** Why a change is refused: the store's code and message. */
export interface BodyOpRefusal {
  code: string;
  message: string;
}

export type BodyOpCheck = (change: BodyOpChange) => BodyOpRefusal | undefined;

const PATH = "/body/value";
const WHERE = "body";

/**
 * The per-op check of an entry's body on `siteId`, its catalog read now. `store` is the room's
 * store (its registry, its catalog support and `unknownComponents`).
 */
export async function bodyOpChecker(
  store: CatalogHolder & { readonly unknownComponents?: UnknownComponents },
  node: { siteId: string; locale?: string | undefined },
): Promise<BodyOpCheck> {
  const site = await siteCatalogOf(store, node.siteId);
  const keep = store.unknownComponents === "keep";
  return (change) => {
    if (change.next === change.before) return undefined;
    try {
      checkChange(site, keep, node, change);
      return undefined;
    } catch (e) {
      if (e instanceof InvariantError) return { code: e.code, message: e.message };
      if (e instanceof ContractValidationError) return { code: "invalid", message: e.message };
      throw e;
    }
  };
}

function checkChange(
  site: SiteCatalog,
  keep: boolean,
  node: { siteId: string; locale?: string | undefined },
  change: BodyOpChange,
): void {
  checkFormWrites(
    WHERE,
    { next: { markdown: change.next }, stored: { markdown: change.before } },
    { forms: change.formsWrite ? "write" : "keep" },
  );
  const verdict = judgeUses(markdownUses(change.next, change.stored, PATH), site);
  if (verdict.unsupported.length)
    throw new InvariantError("catalog_unsupported", `${WHERE}: ${names(verdict.unsupported)}`);
  const unknown = site.unconfirmed
    ? verdict.unknown.filter((f) => !keptWhenUnconfirmed(f.name))
    : verdict.unknown;
  if (!keep && unknown.length)
    throw new InvariantError("unknown_component", `${WHERE}: ${names(unknown)}`);
  checkBodyDirectives(createCatalog({ blocks: site.blocks, omit: site.omit }), change.next, WHERE);
  checkCaptions({
    siteId: node.siteId,
    where: WHERE,
    locale: node.locale,
    markdown: { next: change.next, stored: change.before, path: PATH },
    changed: new Set(),
  });
}

const names = (findings: readonly { path: string; message: string }[]) =>
  findings.map((f) => `${f.path}: ${f.message}`).join("; ");
