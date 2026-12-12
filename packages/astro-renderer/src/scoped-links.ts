/**
 * #762 (C): what a page in another locale needs to keep its links in its language
 * (`linkLocalizer`): for each default-locale path the page links to, that entry's version in the
 * page's locale. A scoped snapshot of a multi-locale site answers it from the index's `links`
 * scope, keyed by the normalized default-locale path (the localizer's own input), reading only
 * the groups of the paths the page holds; nothing is built from the default locale's records.
 */
import type { LinkTarget, LinkVersion } from "@cloudhal/core-ts";
import { gateState } from "@cloudhal/core-ts/availability";
import type { Scoped } from "./scoped-views.ts";

/** Whether a target (or a version) has a public URL at `now` (`null`: previews, every one). */
function routable(t: LinkTarget | LinkVersion, now: number | null): boolean {
  if (now === null) return true;
  if (gateState(t, now) !== "open") return false;
  return !(t.derived?.action === "hide" && !(now < t.derived.at));
}

/**
 * For each of `paths` that is a routable default-locale entry's: its version's path in `locale`
 * when that version is routable, else `null` (the link stays in the default locale). Paths that
 * are no such entry's are left out. Undefined when the snapshot has no `links` scope.
 */
export async function localizedLinks(
  s: Scoped,
  locale: string,
  paths: readonly string[],
  now: number | null,
): Promise<Map<string, string | null> | undefined> {
  const targets = await s.loaded.scoped.links(paths);
  if (!targets) return undefined;
  const out = new Map<string, string | null>();
  for (const [path, target] of targets) {
    if (!routable(target, now)) continue;
    const version = target.versions.find((v) => v.locale === locale && routable(v, now));
    out.set(path, version ? version.path : null);
  }
  return out;
}
