/**
 * The per-key three-way merge between `main`'s catalogs and the `i18n` branch Weblate works on
 * (issue #112, ADR-0034 amendment of 2026-11-29). Both directions use it:
 *
 * - `sync` (main → branch) must not overwrite a reviewer's edit that is on the branch but not yet
 *   imported into main;
 * - `stage` (branch → main) must not revert a change main made since the last sync (a `translate`
 *   skill draft, a new English key).
 *
 * `base` is the branch as the last sync wrote it, `ours` is main's export now, `theirs` is the
 * branch now. Per key: whoever changed it since `base` wins; when both did, the branch wins (a
 * person's edit on Weblate beats a machine draft on main) and the key is reported. English's key
 * order and set decide the result, so keys main removed drop out and new ones come from main.
 */

export type Tree = { [key: string]: string | Tree };

export interface MergeResult {
  tree: Tree;
  /** Keys whose branch value was taken (a person's edit since the last sync). */
  fromBranch: string[];
  /** Keys both sides changed since the last sync; the branch value was kept. */
  conflicts: string[];
}

const sub = (tree: Tree | undefined, key: string): Tree | undefined => {
  const v = tree?.[key];
  return v && typeof v === "object" ? v : undefined;
};
const str = (tree: Tree | undefined, key: string): string | undefined => {
  const v = tree?.[key];
  return typeof v === "string" ? v : undefined;
};

/** Merges one catalog file of one language; `english` gives the keys and their order. */
export function mergeCatalog(input: {
  english: Tree;
  ours: Tree;
  theirs: Tree | undefined;
  base: Tree | undefined;
}): MergeResult {
  const result: MergeResult = { tree: {}, fromBranch: [], conflicts: [] };
  walk(input.english, { at: input, prefix: "", out: result.tree, result });
  return result;
}

interface Level {
  at: { ours: Tree | undefined; theirs: Tree | undefined; base: Tree | undefined };
  prefix: string;
  out: Tree;
  result: MergeResult;
}

function walk(english: Tree, { at, prefix, out, result }: Level) {
  for (const [key, value] of Object.entries(english)) {
    const where = `${prefix}${key}`;
    if (typeof value !== "string") {
      const child: Tree = {};
      walk(value, {
        at: { ours: sub(at.ours, key), theirs: sub(at.theirs, key), base: sub(at.base, key) },
        prefix: `${where}.`,
        out: child,
        result,
      });
      out[key] = child;
      continue;
    }
    const ours = str(at.ours, key);
    const theirs = str(at.theirs, key);
    const base = str(at.base, key);
    // Weblate writes nothing (or "") for a string nobody translated: main's draft stays.
    if (!theirs || theirs === ours || theirs === base || base === undefined) {
      if (ours !== undefined) out[key] = ours;
      else if (theirs) out[key] = theirs;
      continue;
    }
    out[key] = theirs;
    if (ours === base || ours === undefined) result.fromBranch.push(where);
    else result.conflicts.push(where);
  }
}
