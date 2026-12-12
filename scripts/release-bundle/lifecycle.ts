/**
 * The manifest's `durableObjects.lifecycleChange` (RFC-0046 §8, #578), derived from git instead of
 * hand-set: a release is a lifecycle change exactly when the admin Worker config at its commit
 * declares a Durable Objects migration tag that the previous release's commit does not.
 *
 * - The tags are the `tag:` values of the `migrations` array in `WORKER_CONFIG` (string literals,
 *   or constants of the same file), read with `git show <rev>:<path>`, never from the working tree,
 *   so the same commit always gives the same flag.
 * - The previous release is the highest semver `v*` tag that is an ancestor of the commit, other
 *   than the commit's own version (a re-run after the tag exists).
 * - No previous tag means `true` (the conservative answer). A previous commit without the config
 *   file has no tags, so it gives `true` too. The commit's own config must parse.
 *
 * Offline: git only, no network. The bundle job checks out with `fetch-depth: 0`, which fetches the
 * tags.
 */
import { execFileSync } from "node:child_process";

/** The file whose `migrations` array the admin Worker's wrangler config is generated from. */
export const WORKER_CONFIG = "packages/cli/src/cloudflare/config.ts";

const VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$/;
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*/;

/** The value at `at` in `source`: a double-quoted literal, or an identifier's `const` value. */
function tagValue(source: string, at: number): string {
  let i = at;
  while (source[i] === " ") i++;
  if (source[i] === '"') {
    const end = source.indexOf('"', i + 1);
    if (end === -1) throw new Error(`${WORKER_CONFIG}: an unterminated migration tag`);
    return source.slice(i + 1, end);
  }
  const name = IDENT.exec(source.slice(i, i + 200))?.[0];
  if (!name)
    throw new Error(`${WORKER_CONFIG}: a migration tag that is neither a string nor a name`);
  const decl = `const ${name} = "`;
  const d = source.indexOf(decl);
  const end = d === -1 ? -1 : source.indexOf('"', d + decl.length);
  if (end === -1)
    throw new Error(`${WORKER_CONFIG}: the migration tag ${name} is not a string const`);
  return source.slice(d + decl.length, end);
}

/** The Durable Objects migration tags a Worker config source declares, in order. */
export function migrationTagsOf(source: string): string[] {
  const open = source.indexOf("migrations: [");
  if (open === -1) return [];
  let depth = 0;
  let close = -1;
  for (let i = open + "migrations: ".length; i < source.length; i++) {
    if (source[i] === "[") depth++;
    else if (source[i] === "]" && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close === -1) throw new Error(`${WORKER_CONFIG}: the migrations array is not closed`);
  const tags: string[] = [];
  for (let at = source.indexOf("tag:", open); at !== -1 && at < close; ) {
    tags.push(tagValue(source, at + "tag:".length));
    at = source.indexOf("tag:", at + 1);
  }
  return tags;
}

type Parsed = { core: readonly [number, number, number]; pre: string[] };

function parseVersion(v: string): Parsed | undefined {
  const m = VERSION.exec(v);
  if (!m) return undefined;
  return {
    core: [Number(m[1]), Number(m[2]), Number(m[3])],
    pre: m[4] ? m[4].slice(1).split(".") : [],
  };
}

function comparePre(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return b.length - a.length; // a release sorts above its prereleases
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i] as string;
    const y = b[i] as string;
    const nx = /^[0-9]+$/.test(x);
    const ny = /^[0-9]+$/.test(y);
    if (nx && ny && Number(x) !== Number(y)) return Number(x) - Number(y);
    if (nx !== ny) return nx ? -1 : 1;
    if (!nx && x !== y) return x < y ? -1 : 1;
  }
  return a.length - b.length;
}

/** Semver precedence of two `X.Y.Z[-pre]` versions (both must parse). */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`not a version: ${pa ? b : a}`);
  const core = pa.core.map((n, i) => n - (pb.core[i] ?? 0)).find((d) => d !== 0);
  return core ?? comparePre(pa.pre, pb.pre);
}

/** The highest `v<semver>` tag of `tags` other than `v<version>`; undefined when there is none. */
export function previousReleaseTag(tags: readonly string[], version: string): string | undefined {
  let best: string | undefined;
  for (const t of tags) {
    if (!t.startsWith("v") || t === `v${version}` || !parseVersion(t.slice(1))) continue;
    if (!best || compareVersions(t.slice(1), best.slice(1)) > 0) best = t;
  }
  return best;
}

/** True when `current` has a tag `previous` lacks; with no previous release, true. */
export function lifecycleChangeOf(
  current: readonly string[],
  previous: readonly string[] | undefined,
): boolean {
  if (previous === undefined) return true;
  const had = new Set(previous);
  return current.some((t) => !had.has(t));
}

export interface LifecycleDerivation {
  readonly lifecycleChange: boolean;
  /** The previous release's tag, when there is one. */
  readonly previousTag?: string;
  /** The migration tags at the commit. */
  readonly tags: readonly string[];
  /** The tags the previous release lacks. */
  readonly added: readonly string[];
}

const git = (repo: string, args: readonly string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function showConfig(repo: string, rev: string): string | undefined {
  try {
    return git(repo, ["show", `${rev}:${WORKER_CONFIG}`]);
  } catch {
    return undefined;
  }
}

/** Derives the flag of the release `version` built from `commit` in the git repository `repo`. */
export function deriveLifecycleChange(
  repo: string,
  commit: string,
  version: string,
): LifecycleDerivation {
  const source = showConfig(repo, commit);
  if (source === undefined) throw new Error(`git has no ${WORKER_CONFIG} at ${commit}`);
  const tags = migrationTagsOf(source);
  const merged = git(repo, ["tag", "--merged", commit, "--list", "v*"]).split("\n").filter(Boolean);
  const previousTag = previousReleaseTag(merged, version);
  if (!previousTag)
    return { lifecycleChange: lifecycleChangeOf(tags, undefined), tags, added: tags };
  const before = showConfig(repo, `refs/tags/${previousTag}`);
  const previous = before === undefined ? [] : migrationTagsOf(before);
  const had = new Set(previous);
  return {
    lifecycleChange: lifecycleChangeOf(tags, previous),
    previousTag,
    tags,
    added: tags.filter((t) => !had.has(t)),
  };
}
