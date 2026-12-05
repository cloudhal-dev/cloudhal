/** RFC-0051 §4's deploy audit from the CLI side: one call per served site, never a failure. */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildCatalogManifest } from "@cloudhal/core-ts/surfaces";
import { afterAll, describe, expect, it } from "vitest";
import { catalogAudit } from "../src/commands/deploy/catalog-audit.ts";

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

const COUNTS = {
  nodes: 4,
  checked: 4,
  complete: true,
  broken: 2,
  nodesWithDrops: 1,
  migratable: 1,
  byReason: { props: 2 },
  unconfirmed: false,
};

describe("catalogAudit", () => {
  it("posts the built hash once per site and reports counts or warnings", async () => {
    const projectDir = await mkdtemp(path.join(tmpdir(), "ch-audit-"));
    dirs.push(projectDir);
    const expected = (await buildCatalogManifest({})).hash;
    const calls: { url: string; auth: string | null; body: unknown }[] = [];
    const answers: Record<string, () => Response> = {
      site_ok00000001: () => Response.json({ matched: true, counts: COUNTS }),
      site_pending001: () =>
        Response.json({ error: "catalog_pending", message: "still rolling out" }, { status: 409 }),
      site_old0000001: () => new Response("not found", { status: 404 }),
    };
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        auth: headers.get("authorization"),
        body: JSON.parse(String(init?.body)),
      });
      const id = url.split("/")[6] as string;
      const answer = answers[id];
      if (!answer) throw new Error("connection refused");
      return answer();
    }) as typeof fetch;
    const lines: string[] = [];
    const checks = await catalogAudit({
      projectDir,
      adminUrl: "https://admin.example.test",
      token: "tok",
      siteIds: [
        "site_ok00000001",
        "site_pending001",
        "site_ok00000001",
        "site_old0000001",
        "site_down000001",
      ],
      fetch: fake,
      log: (l) => lines.push(l),
    });
    expect(calls).toHaveLength(4);
    expect(calls[0]).toEqual({
      url: "https://admin.example.test/api/admin/sites/site_ok00000001/catalog/check",
      auth: "Bearer tok",
      body: { hash: expected },
    });
    expect(checks).toEqual([
      { siteId: "site_ok00000001", matched: true, counts: COUNTS },
      { siteId: "site_pending001", matched: false, warning: "still rolling out" },
      {
        siteId: "site_old0000001",
        matched: false,
        warning: "the admin Worker has no catalog check yet",
      },
      { siteId: "site_down000001", matched: false, warning: "connection refused" },
    ]);
    expect(lines[0]).toMatch(
      /2 published block\(s\) in 1 node\(s\) no longer draw; 1 repair_blocks/,
    );
    expect(lines.slice(1).every((l) => l.startsWith("warning: catalog check for"))).toBe(true);
  });

  it("a theme whose blocks do not load skips the audit with a warning", async () => {
    const projectDir = await mkdtemp(path.join(tmpdir(), "ch-audit-"));
    dirs.push(projectDir);
    const { mkdir, writeFile } = await import("node:fs/promises");
    await mkdir(path.join(projectDir, "src"), { recursive: true });
    await writeFile(path.join(projectDir, "src/blocks.ts"), "export const nothing = 1;\n");
    const lines: string[] = [];
    const checks = await catalogAudit({
      projectDir,
      adminUrl: "https://admin.example.test",
      token: "tok",
      siteIds: ["site_ok00000001"],
      fetch: (() => {
        throw new Error("never called");
      }) as typeof fetch,
      log: (l) => lines.push(l),
    });
    expect(checks).toEqual([]);
    expect(lines).toEqual([expect.stringMatching(/^warning: catalog check skipped: .*blockTypes/)]);
  });
});
