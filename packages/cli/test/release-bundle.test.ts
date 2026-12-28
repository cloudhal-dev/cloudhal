import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isValid } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { buildReleaseBundle, scanForSecrets } from "../../../scripts/release-bundle/build.ts";
import {
  compareVersions,
  deriveLifecycleChange,
  lifecycleChangeOf,
  migrationTagsOf,
  previousReleaseTag,
  WORKER_CONFIG,
} from "../../../scripts/release-bundle/lifecycle.ts";
import {
  assetHash,
  bundleEntries,
  canonicalJson,
  checkLimits,
  LIMITS,
} from "../../../scripts/release-bundle/manifest.ts";
import {
  ignoreMatcher,
  migrationNames,
  readBuildOutput,
  readDeploySecrets,
} from "../../../scripts/release-bundle/read-build.ts";
import * as standard from "../../../scripts/release-bundle/standard.ts";
import { gzipBytes, tarArchive } from "../../../scripts/release-bundle/tar.ts";
import { committedAt, lifecycleOf, toolchainOf } from "../../../scripts/release-bundle.ts";
import * as cfg from "../src/cloudflare/config.ts";
import { SECRET_KEYS, SITE_SECRET_KEYS } from "../src/commands/deploy/state.ts";
import {
  COMMIT,
  type FixtureProject,
  facts,
  fixtureProject,
} from "./fixtures/release-bundle/fixture.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const enc = new TextEncoder();
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

let fx: FixtureProject | undefined;
afterEach(() => {
  if (fx) rmSync(fx.root, { recursive: true, force: true });
  fx = undefined;
});

async function build(extra?: Record<string, string>, over?: Parameters<typeof facts>[0]) {
  fx = fixtureProject(extra);
  const out = readBuildOutput({ project: fx.project, studio: fx.studio });
  return buildReleaseBundle(
    out,
    facts(over),
    readDeploySecrets(path.join(fx.project, ".cloudhal/deploy/secrets.json")),
  );
}

describe("golden vectors (equal to the dev-bundle.ts of the remote deployer that first consumed bundles)", () => {
  it("assetHash = sha256(base64(bytes) + extension)[0:32]", () => {
    expect(assetHash("/favicon.svg", enc.encode("<svg/>"))).toBe(
      "631b5e37230fd031efdc7d00e06edf26",
    );
    expect(assetHash("/LICENSE", enc.encode("MIT\n"))).toBe("7626dd24f1b1407333cb4d7381c3bd8a");
    expect(assetHash("/img/Photo.JPG", new Uint8Array([0, 1, 2, 255]))).toBe(
      "ea5d106a73084f9d717f0e41b71f7dec",
    );
  });

  it("the tar bytes (ustar, PAX path for a long name, fixed mtime/uid/gid/mode)", () => {
    const tar = tarArchive(
      [
        { path: "admin/modules/worker.js", bytes: enc.encode("export default {};\n") },
        { path: `site/assets/${"d/".repeat(50)}long-name.txt`, bytes: enc.encode("long\n") },
        { path: "site/assets/empty.txt", bytes: new Uint8Array(0) },
        { path: "site/modules/entry.mjs", bytes: enc.encode("x".repeat(700)) },
      ],
      1762857600,
    );
    expect(tar.length).toBe(6144);
    expect(sha256(tar)).toBe("566424a5bebaf5173867eb5b95ffa4b8dcf329b90efecb250293ce1e9989937e");
  });

  it("gzip carries the fixed header: no flags, mtime 0, OS 255", async () => {
    const gz = await gzipBytes(enc.encode("hello"));
    expect([...gz.subarray(0, 10)]).toEqual([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255]);
  });
});

describe("release bundle build", () => {
  it("is byte-identical across two builds of the same input", async () => {
    const a = await build();
    const first = { ...a.files };
    rmSync(fx?.root ?? "", { recursive: true, force: true });
    const b = await build();
    for (const name of Object.keys(first))
      expect(sha256(b.files[name] as Uint8Array)).toBe(sha256(first[name] as Uint8Array));
    expect(Object.keys(b.files).sort()).toEqual(
      ["cloudhal-release-0.8.0.tar.gz", "manifest.json", "release-statement.json"].sort(),
    );
  });

  it("writes canonical documents that validate as both core-contracts roots", async () => {
    const b = await build();
    const manifest = JSON.parse(new TextDecoder().decode(b.manifestBytes));
    const statement = JSON.parse(new TextDecoder().decode(b.statementBytes));
    expect(isValid("release-manifest", manifest)).toBe(true);
    expect(isValid("release-statement", statement)).toBe(true);
    expect(new TextDecoder().decode(b.statementBytes)).toBe(canonicalJson(statement));
    expect(b.statementBytes.length).toBeLessThanOrEqual(LIMITS.statementBytes);
    expect(statement.manifest).toEqual({
      name: "manifest.json",
      sha256: sha256(b.manifestBytes),
      bytes: b.manifestBytes.length,
    });
    expect(statement.tarball).toEqual({
      name: "cloudhal-release-0.8.0.tar.gz",
      sha256: sha256(b.tarball),
      bytes: b.tarball.length,
    });
    expect(statement.signing).toEqual({
      keyId: "cloudhal-release-2026a",
      algorithm: "Ed25519",
      signature: "release-statement.sig",
    });
    expect(manifest.signing).toEqual(statement.signing);
    for (const k of ["version", "channel", "securityRelease", "commit", "createdAt"])
      expect(statement[k]).toEqual(manifest[k]);
    expect(manifest.toolchain).toMatchObject({
      producer: "cloudhal-release-bundle",
      starter: "blog",
      cli: "0.8.0",
    });
    expect(manifest.migrations).toMatchObject({ first: "0001_init", last: "0002_auth", count: 2 });
    expect(manifest.runtime).toEqual({
      compatibilityDate: "2026-10-01",
      compatibilityFlags: ["nodejs_compat"],
    });
  });

  /** The fixture's site build as `cloudhal deploy` hands an adapter 15 one to Wrangler (RFC-0062). */
  const ADAPTER_15 = {
    "project/.wrangler/deploy/config.json":
      '{"configPath":"../../.cloudhal/deploy/site/wrangler.jsonc"}',
    "project/.cloudhal/deploy/site/wrangler.jsonc": `// Generated\n${JSON.stringify({
      main: "bundle/entry.mjs",
      compatibility_date: "2026-11-30",
      assets: { binding: "ASSETS", directory: "assets" },
    })}`,
    "project/.cloudhal/deploy/site/assets/_headers": "/*\n  X-From: 15\n",
    "project/.cloudhal/deploy/site/assets/new.svg": "<svg/>",
  };

  it("takes the assets and runtime Wrangler deploys, not an adapter 14 build left in dist/", async () => {
    const b = await build(ADAPTER_15);
    const manifest = JSON.parse(new TextDecoder().decode(b.manifestBytes));
    expect(b.parts.filter((p) => p.startsWith("site/"))).toEqual([
      "site/assets/new.svg",
      "site/modules/chunks/page.mjs",
      "site/modules/entry.mjs",
    ]);
    expect(manifest.workers.site.assets.headers).toBe("/*\n  X-From: 15\n");
    expect(manifest.runtime).toEqual({ compatibilityDate: "2026-11-30", compatibilityFlags: [] });
  });

  it("scans and limits those assets like the others", async () => {
    const site = "project/.cloudhal/deploy/site/assets";
    await expect(build({ ...ADAPTER_15, [`${site}/_redirects`]: "/a /b 301\n" })).rejects.toThrow(
      /_redirects/,
    );
    if (fx) rmSync(fx.root, { recursive: true, force: true });
    fx = fixtureProject(ADAPTER_15);
    const value = fx.secrets.CLOUDHAL_PREVIEW_SECRET as string;
    writeFileSync(path.join(fx.root, site, "leak.txt"), value);
    const out = readBuildOutput({ project: fx.project, studio: fx.studio });
    await expect(buildReleaseBundle(out, facts(), [value])).rejects.toThrow(
      /^site\/assets\/leak\.txt contains generated deploy secret #1/,
    );
  });

  it("refuses a project whose site build it cannot find, and never guesses its settings", async () => {
    const config = "project/.cloudhal/deploy/site/wrangler.jsonc";
    const refused = (extra: Record<string, string>) =>
      expect(build({ ...ADAPTER_15, ...extra })).rejects;
    fx = fixtureProject();
    rmSync(path.join(fx.project, ".wrangler"), { recursive: true });
    const { project } = fx;
    expect(() => readBuildOutput({ project })).toThrow(/config\.json is missing.*--dry-run/);
    rmSync(fx.root, { recursive: true, force: true });
    await refused({ [config]: '{"assets":{"directory":"assets"}}' }).toThrow(
      /wrangler\.jsonc has no compatibility_date/,
    );
    rmSync(fx.root, { recursive: true, force: true });
    await refused({ [config]: '{"compatibility_date":"2026-11-30"}' }).toThrow(
      /wrangler\.jsonc names no assets directory/,
    );
  });

  it("derives the channel from the version and keeps the tar sorted with mtime = createdAt", async () => {
    const b = await build(undefined, { version: "0.8.0-rc.1" });
    expect(b.statement.channel).toBe("next");
    expect(b.parts).toEqual([...b.parts].sort());
    expect(b.parts).toContain("admin/assets/index.html");
    expect(b.parts).toContain("site/modules/chunks/page.mjs");
    // source maps, READMEs, _headers, .assetsignore and ignored assets are never parts
    expect(
      b.parts.filter((p) => /\.map$|README|_headers|assetsignore|notes\.txt|private\//.test(p)),
    ).toEqual([]);
    const manifest = JSON.parse(new TextDecoder().decode(b.manifestBytes));
    expect(manifest.workers.site.assets.headers).toBe("/*\n  X-Frame-Options: DENY\n");
  });

  it("refuses a dev- key id, a short commit and a createdAt with milliseconds", async () => {
    await expect(build(undefined, { keyId: "dev-staging-2026a" })).rejects.toThrow(/key-id/);
    await expect(build(undefined, { commit: "abc" })).rejects.toThrow(/commit/);
    await expect(build(undefined, { createdAt: "2026-11-12T08:00:00.000Z" })).rejects.toThrow(
      /whole-second/,
    );
  });

  it("refuses _redirects in the site's assets", async () => {
    await expect(build({ "project/dist/client/_redirects": "/a /b 301\n" })).rejects.toThrow(
      /_redirects/,
    );
  });

  it("refuses a part that contains a deploy secret, naming the part and never the value", async () => {
    fx = fixtureProject();
    const value = fx.secrets.CLOUDHAL_PREVIEW_SECRET as string;
    writeFileSync(
      path.join(fx.project, ".cloudhal/deploy/out/site/chunks/leak.mjs"),
      `const k = "${value}";\n`,
    );
    const out = readBuildOutput({ project: fx.project, studio: fx.studio });
    const secrets = readDeploySecrets(path.join(fx.project, ".cloudhal/deploy/secrets.json"));
    const err = await buildReleaseBundle(out, facts(), secrets).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(
      /^site\/modules\/chunks\/leak\.mjs contains generated deploy secret #2/,
    );
    expect((err as Error).message).not.toContain(value);
  });

  it("scans the manifest too, which carries the _headers text inline", () => {
    const secret = "s".repeat(40);
    expect(() => scanForSecrets([], enc.encode(`{"headers":"${secret}"}`), [secret])).toThrow(
      /^manifest\.json contains/,
    );
  });

  it("enforces the normative limits by part name", () => {
    fx = fixtureProject();
    const out = readBuildOutput({ project: fx.project, studio: fx.studio });
    const big = { path: "/big.bin", bytes: new Uint8Array(LIMITS.assetBytes + 1) };
    const withBig = { ...out, site: { ...out.site, assets: [...out.site.assets, big] } };
    expect(() => checkLimits(withBig, bundleEntries(withBig))).toThrow(
      /^site\/assets\/big\.bin is above 26214400/,
    );
    const many = Array.from({ length: LIMITS.assetsPerWorker + 1 }, (_, i) => ({
      path: `/a${i}`,
      bytes: new Uint8Array(0),
    }));
    const tooMany = { ...out, admin: { ...out.admin, assets: many } };
    expect(() => checkLimits(tooMany, bundleEntries(tooMany))).toThrow(/admin: 20001 assets/);
    const dup = {
      ...out,
      site: { ...out.site, modules: [...out.site.modules, out.site.modules[0] as never] },
    };
    expect(() => checkLimits(dup, bundleEntries(dup))).toThrow(/appears twice/);
  });
});

describe("build inputs", () => {
  it("reads migration names from .ts, .js and .sql files only", () => {
    fx = fixtureProject({ "migrations/0003_more.js": "", "migrations/notes.md": "" });
    expect(migrationNames(fx.migrations)).toEqual(["0001_init", "0002_auth", "0003_more"]);
  });

  it(".assetsignore: basename rules, ** across segments, comments", () => {
    const m = ignoreMatcher("# c\nnotes.txt\n/private/**\n*.map\n");
    expect(m("a/b/notes.txt")).toBe(true);
    expect(m("private/x/y.html")).toBe(true);
    expect(m("x.js.map")).toBe(true);
    expect(m("public/private/x.html")).toBe(false);
    expect(m("notes.txt.bak")).toBe(false);
  });

  it("createdAt is the commit's committer time in whole seconds, UTC", () => {
    expect(committedAt("HEAD")).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(() => committedAt(COMMIT)).toThrow();
  });

  it("toolchain records node and the CLI version, and 'unknown' for a missing package", () => {
    const t = toolchainOf("/nonexistent");
    expect(t.node).toBe(process.versions.node);
    expect(t.cli).toBe(
      JSON.parse(readFileSync(path.join(ROOT, "packages/cli/package.json"), "utf8")).version,
    );
    expect(t.astro).toBe("unknown");
  });
});

describe("standard manifest facts follow the CLI", () => {
  it("Durable Objects, admin routes and cron", () => {
    expect(standard.DURABLE_OBJECTS.map((d) => [d.className, d.migration])).toEqual([
      [cfg.SCHEDULER_CLOCK_CLASS, cfg.SCHEDULER_CLOCK_MIGRATION],
      [cfg.BUILD_ROOMS_CLASS, cfg.BUILD_ROOMS_MIGRATION],
      [cfg.ROOMS_CLASS, cfg.LIVE_MIGRATION],
      [cfg.LOBBIES_CLASS, cfg.LIVE_MIGRATION],
    ]);
    expect(standard.DURABLE_OBJECTS.map((d) => d.name)).toEqual([
      cfg.SCHEDULER_CLOCK_BINDING,
      cfg.BUILD_ROOMS_BINDING,
      cfg.ROOMS_BINDING,
      cfg.LOBBIES_BINDING,
    ]);
    // lifecycleChange is derived per release (#578), never a standard field.
    expect(standard.STANDARD_MANIFEST_FIELDS.durableObjects).toBeUndefined();
    const source = readFileSync(path.join(ROOT, WORKER_CONFIG), "utf8");
    expect(migrationTagsOf(source)).toEqual([
      cfg.SCHEDULER_CLOCK_MIGRATION,
      cfg.BUILD_ROOMS_MIGRATION,
      cfg.LIVE_MIGRATION,
    ]);
    expect(standard.ADMIN_CRON).toBe(cfg.MINUTE_CRON);
    const config = readFileSync(path.join(ROOT, "packages/cli/src/cloudflare/config.ts"), "utf8");
    expect(config).toContain(
      `run_worker_first: ${JSON.stringify(standard.ADMIN_CONFIG.run_worker_first).replaceAll(",", ", ")}`,
    );
  });

  it("the admin and site secrets", () => {
    expect([...standard.ADMIN_SECRETS]).toEqual([...SECRET_KEYS]);
    expect([...standard.SITE_SECRETS].sort()).toEqual([...SITE_SECRET_KEYS].sort());
  });

  it("asks for Workers Admin: an installer creates Workers, which Workers Editor cannot (#225)", () => {
    const scopes = standard.STANDARD_MANIFEST_FIELDS.requiredScopes as readonly string[];
    expect(scopes).toContain("workers-scripts.admin");
    expect(scopes).not.toContain("workers-scripts.edit");
  });
});

/** A Worker config source with `tags` as its migrations: a const for the first, literals after. */
function configSource(tags: readonly string[]): string {
  const [first, ...rest] = tags;
  const items = [
    ...(first ? ["{ tag: FIRST_MIGRATION, new_sqlite_classes: [A] }"] : []),
    ...rest.map((t) => `{ tag: "${t}", new_sqlite_classes: [[B][0]] }`),
  ];
  return `export const FIRST_MIGRATION = "${first ?? ""}";\nexport const x = {\n  migrations: [\n    ${items.join(",\n    ")},\n  ],\n  triggers: { crons: [] },\n};\n`;
}

describe("durableObjects.lifecycleChange is derived from git (#578, RFC-0046 §8)", () => {
  let repo: string | undefined;
  afterEach(() => {
    if (repo) rmSync(repo, { recursive: true, force: true });
    repo = undefined;
  });
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  /** Commits a config with `tags`, tags it with `tag` when given; returns the commit. */
  const commitConfig = (tags: readonly string[], tag?: string) => {
    const file = path.join(repo as string, WORKER_CONFIG);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, configSource(tags));
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", `tags ${tags.join(" ")}`);
    if (tag) git("tag", tag);
    return git("rev-parse", "HEAD");
  };
  const newRepo = () => {
    repo = mkdtempSync(path.join(os.tmpdir(), "release-lifecycle-"));
    git("init", "-q");
  };

  it("reads the migrations array's tags, constants and literals", () => {
    expect(migrationTagsOf(configSource(["v1", "v2", "v3"]))).toEqual(["v1", "v2", "v3"]);
    expect(migrationTagsOf("export const x = { triggers: {} };")).toEqual([]);
    expect(() => migrationTagsOf("const c = { migrations: [{ tag: NOPE }] };")).toThrow(/NOPE/);
  });

  it("the previous release is the highest semver v* tag other than the release's own", () => {
    const tags = ["v0.9.0", "v0.16.0", "v0.15.0", "v0.17.0-next.1", "latest", "v1.x", "v0.17.0"];
    expect(previousReleaseTag(tags, "0.17.0")).toBe("v0.17.0-next.1");
    expect(previousReleaseTag(tags, "0.18.0")).toBe("v0.17.0");
    expect(previousReleaseTag(["v0.16.0"], "0.16.0")).toBeUndefined();
    expect(previousReleaseTag([], "0.1.0")).toBeUndefined();
    expect(compareVersions("0.17.0-next.2", "0.17.0-next.10")).toBeLessThan(0);
    expect(compareVersions("0.17.0-next.1", "0.17.0")).toBeLessThan(0);
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
  });

  it("true exactly when a tag is new; true with no previous release", () => {
    expect(lifecycleChangeOf(["v1", "v2", "v3"], ["v1", "v2"])).toBe(true);
    expect(lifecycleChangeOf(["v1", "v2", "v3"], ["v1", "v2", "v3"])).toBe(false);
    expect(lifecycleChangeOf(["v1"], undefined)).toBe(true);
  });

  it("a new migration tag over the previous v* tag → true", () => {
    newRepo();
    commitConfig(["v1", "v2"], "v0.13.0");
    const head = commitConfig(["v1", "v2", "v3"]);
    expect(deriveLifecycleChange(repo as string, head, "0.14.0")).toEqual({
      lifecycleChange: true,
      previousTag: "v0.13.0",
      tags: ["v1", "v2", "v3"],
      added: ["v3"],
    });
    // A re-run after v0.14.0 is tagged on the commit itself still compares with v0.13.0.
    git("tag", "v0.14.0");
    expect(deriveLifecycleChange(repo as string, head, "0.14.0").previousTag).toBe("v0.13.0");
  });

  it("the same tags as the previous v* tag → false, whatever the working tree holds", () => {
    newRepo();
    commitConfig(["v1", "v2"], "v0.13.0");
    commitConfig(["v1", "v2", "v3"], "v0.14.0");
    const head = commitConfig(["v1", "v2", "v3"]);
    // A tag that is not an ancestor of the commit is not the previous release.
    git("tag", "v9.0.0", git("commit-tree", "-m", "elsewhere", `${head}^{tree}`));
    writeFileSync(path.join(repo as string, WORKER_CONFIG), configSource(["v1", "v2", "v3", "v4"]));
    expect(deriveLifecycleChange(repo as string, head, "0.15.0")).toMatchObject({
      lifecycleChange: false,
      previousTag: "v0.14.0",
      added: [],
    });
  });

  it("no previous v* tag → true", () => {
    newRepo();
    const head = commitConfig(["v1"]);
    expect(deriveLifecycleChange(repo as string, head, "0.1.0")).toMatchObject({
      lifecycleChange: true,
      tags: ["v1"],
    });
    expect(deriveLifecycleChange(repo as string, head, "0.1.0").previousTag).toBeUndefined();
  });

  it("refuses a commit whose config does not declare DURABLE_OBJECTS' migrations", () => {
    newRepo();
    const head = commitConfig(["v1", "v2"]);
    expect(() => lifecycleOf(head, "0.1.0", repo)).toThrow(/declares no migration v3/);
  });

  it("the manifest carries the derived flag next to DURABLE_OBJECTS", async () => {
    const b = await build(undefined, { lifecycleChange: false });
    expect(b.manifest.durableObjects).toEqual({
      bindings: standard.DURABLE_OBJECTS,
      lifecycleChange: false,
    });
    rmSync(fx?.root ?? "", { recursive: true, force: true });
    const t = await build();
    expect((t.manifest.durableObjects as { lifecycleChange: boolean }).lifecycleChange).toBe(true);
  });
});
