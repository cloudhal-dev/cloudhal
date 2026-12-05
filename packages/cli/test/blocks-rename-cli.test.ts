/**
 * RFC-0051 §2: `cloudhal blocks rename <from> <to>` on the local site and, with `--remote`, against
 * an in-process admin API with the deployment token. A theme renamed its `ch-quote` block (refused
 * at deploy since phase B) to `quote-card`; stored drafts move with it, one snapshot after.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import type { Page, Site } from "@cloudhal/core-contracts";
import { SiteGraphStore } from "@cloudhal/core-ts";
import { type BlockType, createBlockRegistry } from "@cloudhal/core-ts/blocks";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.ts";
import { blocksRename, describeBlocksRename } from "../src/commands/blocks-rename.ts";
import { writeProjectConfig } from "../src/index.ts";

const TOKEN = "t".repeat(40);
const person = { kind: "human" as const, id: "user_blocksren01", name: "Owner" };

const quote = (name: string): BlockType => ({
  name,
  title: "Quote",
  where: ["section", "body"],
  props: {
    type: "object",
    additionalProperties: false,
    properties: { author: { type: "string", maxLength: 80 } },
  },
  example: { props: { author: "Ada" } },
});

const THEME = `export const blockTypes = [{ name: "quote-card", title: "Quote", where: ["section", "body"], props: { type: "object", additionalProperties: false, properties: { author: { type: "string", maxLength: 80 } } }, example: { props: { author: "Ada" } } }];\n`;

/** A site with a page and an entry that use `ch-quote`, written by the old theme's store. */
async function seed(store: SiteGraphStore): Promise<{ siteId: string; pageId: string }> {
  let site: Site = await store.createSite({
    projectId: "proj_blocksren01",
    name: "Quotes",
    slug: "quotes",
    defaultLocale: "en",
    locales: ["en"],
    domains: [],
    pageIds: [],
    theme: { name: "blog" },
  });
  const created = await store.createPage(site, {
    siteId: site.id,
    path: "/",
    title: "Home",
    locale: "en",
    status: "draft",
    sections: [
      { id: "sec_quote00001", kind: "component", type: "ch-quote", props: { author: "Ada" } },
      {
        id: "sec_text000001",
        kind: "richText",
        format: "markdown",
        body: 'Intro.\n\n::ch-quote{author="Lin"}\n',
      },
    ],
  });
  site = created.site;
  await store.createContentEntry({
    siteId: site.id,
    collection: "posts",
    slug: "quoted",
    locale: "en",
    status: "draft",
    title: "Quoted",
    body: { format: "markdown", value: 'Well said.\n\n::ch-quote{author="Bo"}\n' },
    fields: {},
    tags: [],
    author: person,
  });
  return { siteId: site.id, pageId: created.page.id };
}

describe("cloudhal blocks rename (RFC-0051 §2)", () => {
  let projectDir: string;
  let siteId: string;
  let pageId: string;
  const log = () => vi.spyOn(console, "log").mockImplementation(() => {});
  const lines = (spy: ReturnType<typeof log>) => spy.mock.calls.map((c) => String(c[0]));

  beforeAll(async () => {
    projectDir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-blocks-rename-"));
    const local = await openLocalStore(path.join(projectDir, ".cloudhal"), {
      blocks: createBlockRegistry([quote("ch-quote"), quote("quote-card")]),
    });
    ({ siteId, pageId } = await seed(local.store));
    await local.close();
    await writeProjectConfig(projectDir, { siteId, dataDir: ".cloudhal" });
    await mkdir(path.join(projectDir, "src"));
    await writeFile(path.join(projectDir, "src", "blocks.ts"), THEME);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await rm(projectDir, { recursive: true, force: true });
  });

  const read = async () => {
    const local = await openLocalStore(path.join(projectDir, ".cloudhal"));
    try {
      return {
        page: (await local.store.getPage(pageId)) as Page,
        entries: await local.store.listContentEntries(siteId),
        snapshots: await local.store.listSnapshots(siteId),
      };
    } finally {
      await local.close();
    }
  };

  it("refuses built-ins, primitives, ch- targets and names the theme lacks", async () => {
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(projectDir);
    try {
      await expect(main(["blocks", "rename", "callout", "quote-card"])).rejects.toThrow(
        /callout is a built-in block/,
      );
      await expect(main(["blocks", "rename", "ch-quote", "Card"])).rejects.toThrow(/primitive/);
      await expect(main(["blocks", "rename", "quote-card", "ch-other"])).rejects.toThrow(
        /reserved/,
      );
      await expect(main(["blocks", "rename", "ch-quote", "testimonial"])).rejects.toThrow(
        /the theme does not declare testimonial/,
      );
      await expect(main(["blocks", "rename", "ch-quote"])).rejects.toThrow(
        /usage: cloudhal blocks rename/,
      );
    } finally {
      cwd.mockRestore();
    }
  });

  it("--dry-run prints the counts and writes nothing; a run writes drafts and one snapshot", async () => {
    const before = await read();
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(projectDir);
    let out = log();
    expect(await main(["blocks", "rename", "ch-quote", "quote-card", "--dry-run"])).toBe(0);
    expect(lines(out)).toEqual([
      "blocks rename ch-quote → quote-card: would rename in 1 page, 1 entry: 1 component section, 0 surface components, 2 directives, 0 surface fence components",
      "dry run: nothing written",
    ]);
    out.mockRestore();
    expect(await read()).toEqual(before);

    out = log();
    expect(await main(["blocks", "rename", "ch-quote", "quote-card"])).toBe(0);
    const printed = lines(out);
    out.mockRestore();
    cwd.mockRestore();
    expect(printed[0]).toBe(
      "blocks rename ch-quote → quote-card: renamed in 1 page, 1 entry: 1 component section, 0 surface components, 2 directives, 0 surface fence components",
    );
    const after = await read();
    expect(printed[1]).toBe(
      `snapshot ${after.snapshots[0]?.id}; nothing is live yet: review the snapshot diff and publish`,
    );
    expect(after.snapshots).toHaveLength(before.snapshots.length + 1);
    expect(after.page.sections[0]).toMatchObject({ type: "quote-card" });
    expect(after.page.sections[1]).toMatchObject({
      body: 'Intro.\n\n::quote-card{author="Lin"}\n',
    });
    expect(after.page.status).toBe("draft");
    expect(after.entries[0]?.body.value).toBe('Well said.\n\n::quote-card{author="Bo"}\n');
  });

  it("--remote renames on the deployment with the deployment token", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const blobs = new MemoryBlobStore();
    const old = new SiteGraphStore({
      sql,
      blobs,
      blocks: createBlockRegistry([quote("ch-quote"), quote("quote-card")]),
    });
    await old.init();
    const remote = await seed(old);
    // The deployed admin Worker bundles the renamed theme.
    const store = new SiteGraphStore({
      sql,
      blobs,
      blocks: createBlockRegistry([quote("quote-card")]),
    });
    const app = createApi({ store, admin: { deployToken: TOKEN, storage: { sql, blobs } } });
    const calls: string[] = [];
    const f = ((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method} ${new URL(String(input)).pathname}`);
      return app.fetch(new Request(input, init));
    }) as typeof fetch;
    const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-blocks-remote-"));
    try {
      await writeProjectConfig(dir, { siteId: remote.siteId, dataDir: ".cloudhal" });
      const deployDir = path.join(dir, ".cloudhal", "deploy");
      await mkdir(deployDir, { recursive: true });
      await writeFile(
        path.join(deployDir, "state.json"),
        JSON.stringify({ name: "quotes", adminUrl: "https://quotes-admin.example" }),
      );
      await writeFile(
        path.join(deployDir, "secrets.json"),
        JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: TOKEN }),
      );
      const options = {
        projectDir: dir,
        remote: true,
        fetch: f,
        from: "ch-quote",
        to: "quote-card",
      };

      const dry = await blocksRename({ ...options, dryRun: true });
      expect(dry).toMatchObject({ dryRun: true, written: 0, nodes: { pages: 1, entries: 1 } });
      await expect(blocksRename({ ...options, to: "faq" })).rejects.toThrow(
        /the deployment refused \(422 block_rename_refused\): faq is a built-in block/,
      );
      const r = await blocksRename(options);
      expect(r).toMatchObject({ done: true, written: 2, skipped: [], leftovers: [] });
      expect(describeBlocksRename(r).at(-1)).toMatch(/^snapshot \S+; nothing is live yet/);
      expect(calls).toEqual(Array(3).fill(`POST /api/admin/sites/${remote.siteId}/blocks/rename`));
      expect((await store.getPage(remote.pageId))?.sections[0]).toMatchObject({
        type: "quote-card",
      });
      expect((await store.listSnapshots(remote.siteId))[0]?.actor).toMatchObject({
        kind: "system",
      });

      await writeFile(
        path.join(deployDir, "secrets.json"),
        JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: "x".repeat(40) }),
      );
      await expect(blocksRename(options)).rejects.toThrow(/401/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
