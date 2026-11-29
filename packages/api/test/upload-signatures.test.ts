/**
 * RFC-0048 §2.2: an agent upload link's signature binds every field of its row, and neither kind
 * of upload signature verifies as the other.
 */
import type { AgentUpload, UploadTicket } from "@cloudhal/core-ts";
import { describe, expect, it } from "vitest";
import {
  agentUploadPath,
  signAgentUpload,
  signUploadTicket,
  uploadSecretOf,
  verifyAgentUpload,
  verifyUploadTicket,
} from "../src/uploads.ts";

const SECRET = "upload-signature-test-secret-0123456789ab";
const upload: AgentUpload = {
  id: "upl_sigtest00001",
  siteId: "site_sigtest0001",
  actor: { kind: "agent", id: "agent_sigtest001" },
  bytes: 1234,
  mediaType: "text/csv",
  sha256: "a".repeat(64),
  fields: {},
  state: "open",
  attempts: 0,
  expiresAt: "2026-11-29T10:10:00.000Z",
  completeBy: "2026-11-29T11:00:00.000Z",
  createdAt: "2026-11-29T10:00:00.000Z",
};

describe("agent upload link signatures", () => {
  it("verifies its own row and fails when any bound field changes", async () => {
    const sig = await signAgentUpload(SECRET, upload);
    expect(sig).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await verifyAgentUpload(SECRET, upload, sig)).toBe(true);
    const changed: Partial<AgentUpload>[] = [
      { id: "upl_sigtest00002" },
      { siteId: "site_sigtest0002" },
      { actor: { kind: "agent", id: "agent_sigtest002" } },
      { actor: { kind: "human", id: "agent_sigtest001" } },
      { bytes: 1235 },
      { mediaType: "text/tab-separated-values" },
      { sha256: "b".repeat(64) },
      { expiresAt: "2026-11-29T10:10:00.001Z" },
    ];
    for (const c of changed)
      expect(await verifyAgentUpload(SECRET, { ...upload, ...c }, sig), JSON.stringify(c)).toBe(
        false,
      );
    expect(await verifyAgentUpload("another-secret-0123456789abcdefghijkl", upload, sig)).toBe(
      false,
    );
    expect(await verifyAgentUpload(SECRET, upload, undefined)).toBe(false);
    expect(await verifyAgentUpload(SECRET, upload, `${sig}x`)).toBe(false);
  });

  it("a Studio ticket's signature never verifies as an agent link, nor the reverse", async () => {
    const ticket: UploadTicket = {
      id: upload.id,
      siteId: upload.siteId,
      actor: upload.actor,
      bytes: upload.bytes,
      mediaType: upload.mediaType,
      sha256: upload.sha256,
      options: {},
      state: "open",
      expiresAt: upload.expiresAt,
      createdAt: upload.createdAt,
    };
    const studio = await signUploadTicket(SECRET, ticket);
    const agent = await signAgentUpload(SECRET, upload);
    expect(studio).not.toBe(agent);
    expect(await verifyAgentUpload(SECRET, upload, studio)).toBe(false);
    expect(await verifyUploadTicket(SECRET, ticket, agent)).toBe(false);
    // Byte secrets derive per label too.
    const bytes = new TextEncoder().encode(SECRET);
    expect(await verifyAgentUpload(bytes, upload, await signUploadTicket(bytes, ticket))).toBe(
      false,
    );
    expect(await verifyAgentUpload(bytes, upload, agent)).toBe(true);
  });

  it("builds the link's path and picks the first configured secret of 32 bytes", () => {
    expect(agentUploadPath(upload, "SIG")).toBe(
      "/api/sites/site_sigtest0001/assets/agent-uploads/upl_sigtest00001?sig=SIG",
    );
    expect(uploadSecretOf([undefined, "short", SECRET, "x".repeat(40)])).toEqual({
      secret: SECRET,
      shared: true,
    });
    const random = uploadSecretOf([undefined, "short"]);
    expect(random.shared).toBe(false);
    expect((random.secret as Uint8Array).byteLength).toBe(32);
  });
});
