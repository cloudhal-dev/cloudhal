import { describe, expect, it } from "vitest";
import { agentUploadMedia } from "../src/agent-uploads.ts";

describe("RFC-0048: the admin Worker's upload-link vars", () => {
  it("turns links off with `off`, takes a cap of 1 byte to 100 MB, and ignores anything else", () => {
    expect(agentUploadMedia({})).toEqual({});
    expect(agentUploadMedia({ CLOUDHAL_AGENT_UPLOADS: " OFF " })).toEqual({ agentUploads: false });
    expect(agentUploadMedia({ CLOUDHAL_AGENT_UPLOADS: "on" })).toEqual({});
    expect(agentUploadMedia({ CLOUDHAL_AGENT_UPLOAD_BYTES: "1000000" })).toEqual({
      agentUploadBytes: 1_000_000,
    });
    for (const bad of ["0", "-1", "1.5", "lots", String(101 * 1024 * 1024)])
      expect(agentUploadMedia({ CLOUDHAL_AGENT_UPLOAD_BYTES: bad })).toEqual({});
  });
});
