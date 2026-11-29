/**
 * RFC-0048: `cloudhal.json` `media.agentUploads` and `media.agentUploadBytes` are read leniently,
 * become the admin Worker's vars, and are deploy-time keys (a release bundle never refuses them).
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminWorkerConfig } from "../src/cloudflare/config.ts";
import { buildKeyProblems } from "../src/config-build-keys.ts";
import { agentUploadVars, parseAgentUploads, readAgentUploads } from "../src/config-media.ts";

const names = { name: "news", databaseName: "news-db", bucketName: "news-files" };
const admin = { ...names, studioDir: "studio", main: "./worker.ts" };

describe("cloudhal.json media: agent upload links", () => {
  it("reads the two keys leniently and leaves the starter's keys alone", () => {
    expect(
      parseAgentUploads({ media: { agentUploads: false, agentUploadBytes: 1_000_000 } }),
    ).toEqual({ agentUploads: false, agentUploadBytes: 1_000_000 });
    expect(parseAgentUploads({ media: { transform: "none" } })).toBeUndefined();
    expect(parseAgentUploads({ media: { agentUploads: true } })).toBeUndefined();
    expect(parseAgentUploads({ media: { agentUploadBytes: 200 * 1024 * 1024 } })).toBeUndefined();
    expect(parseAgentUploads({ media: { agentUploadBytes: 1.5 } })).toBeUndefined();
    expect(parseAgentUploads({})).toBeUndefined();
  });

  it("reads the project's file, and nothing without one", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "cloudhal-media-"));
    try {
      expect(await readAgentUploads(dir)).toBeUndefined();
      await writeFile(
        path.join(dir, "cloudhal.json"),
        JSON.stringify({ siteId: "site_abcdefgh", media: { agentUploadBytes: 5_000_000 } }),
      );
      expect(await readAgentUploads(dir)).toEqual({ agentUploadBytes: 5_000_000 });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("become the admin Worker's vars, and only when set", () => {
    expect(agentUploadVars(undefined)).toEqual({});
    const vars = adminWorkerConfig({
      ...admin,
      uploads: { agentUploads: false, agentUploadBytes: 1_000_000 },
    }).vars as Record<string, string>;
    expect(vars).toMatchObject({
      CLOUDHAL_AGENT_UPLOADS: "off",
      CLOUDHAL_AGENT_UPLOAD_BYTES: "1000000",
    });
    const none = adminWorkerConfig(admin).vars as Record<string, string>;
    expect(none).not.toHaveProperty("CLOUDHAL_AGENT_UPLOADS");
    expect(none).not.toHaveProperty("CLOUDHAL_AGENT_UPLOAD_BYTES");
  });

  it("are deploy keys: a release bundle takes any value", () => {
    expect(
      buildKeyProblems(
        { siteId: "site_abcdefgh", media: { agentUploads: false, agentUploadBytes: 1000 } },
        {},
      ),
    ).toEqual([]);
  });
});
