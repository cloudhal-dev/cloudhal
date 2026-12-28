/**
 * RFC-0053 §6 "Every writer" (kept by RFC-0057 §6): a write that adds or changes a Form needs
 * `forms:write`. The check runs beside the catalog rules in the page, entry and site writers
 * (`checkCatalog`), so MCP, REST, Studio, translations and carry-over writers are all covered: a
 * carry-over writer keeps its catalog exemption only where no Form's signature changes.
 *
 * The store does not know who is writing. A caller acting for someone without `forms:write` hands
 * on `withoutFormWrites(store)`, a view whose writers refuse such a write (403 `missing_scope`);
 * the MCP server and the REST API do so once per call, from the caller's scopes.
 */

import type { Actor } from "@cloudhal/core-contracts";
import { InvariantError } from "../errors.ts";
import type { SiteGraphStore } from "../store.ts";
import { changedForms, type FormSource, nodeForms } from "../surfaces/form-signature.ts";
import type { CatalogWriteOptions } from "./types.ts";

/** The scope a Form change needs (agent-runtime's `Scope`; core-ts does not depend on it). */
export const FORMS_WRITE_SCOPE = "forms:write";

/** Refuses a write that adds or changes a Form when `options.forms` is `keep`. */
export function checkFormWrites(
  where: string,
  write: { readonly next: FormSource; readonly stored: FormSource },
  options: Pick<CatalogWriteOptions, "forms">,
): void {
  if (options.forms !== "keep") return;
  const changed = changedForms(nodeForms(write.stored), nodeForms(write.next));
  if (changed.length === 0) return;
  throw new InvariantError(
    "missing_scope",
    `${where}: adding or changing a reader form needs ${FORMS_WRITE_SCOPE}; ask a person who holds it (an Editor or above) to add or change the Form in Studio`,
    { scope: FORMS_WRITE_SCOPE, forms: changed.map((f) => f.ref) },
  );
}

/** The writers and the position of their options argument. */
const WRITERS: Readonly<Record<string, number>> = {
  updateSite: 1,
  createPage: 2,
  updatePage: 1,
  createContentEntry: 1,
  updateContentEntry: 1,
  addCorrection: 2,
};

/**
 * A view of `store` whose writers refuse to add or change a Form (`forms: "keep"`); everything
 * else is the store itself. For a caller without `forms:write`.
 */
export function withoutFormWrites(store: SiteGraphStore): SiteGraphStore {
  return new Proxy(store, {
    get(target, key) {
      // A view for a writer stays one without the scope.
      if (key === "as") return (actor: Actor) => withoutFormWrites(target.as(actor));
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== "function") return value;
      const at = typeof key === "string" && Object.hasOwn(WRITERS, key) ? WRITERS[key] : undefined;
      if (at === undefined) return value.bind(target);
      return (...args: unknown[]) => {
        const next = [...args];
        next[at] = { ...((next[at] as object | undefined) ?? {}), forms: "keep" };
        return (value as (...a: unknown[]) => unknown).apply(target, next);
      };
    },
  });
}
