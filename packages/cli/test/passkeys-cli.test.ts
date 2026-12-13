/** RFC-0060 §6 in the CLI: where Studio passkeys work under `cloudhal studio` and after a deploy. */
import { describe, expect, it } from "vitest";
import { adminWorkerConfig } from "../src/cloudflare/config.ts";
import { type StudioServer, studioPasskeys } from "../src/commands/studio-options.ts";

const server = (baseUrl?: string): StudioServer => ({
  port: 8787,
  hostname: "127.0.0.1",
  baseUrl,
  behindProxy: false,
});

describe("Studio passkeys (RFC-0060 §6)", () => {
  it("cloudhal studio: localhost and its local origins, or the base URL's host", () => {
    expect(studioPasskeys(server(), {})).toEqual({
      rpID: "localhost",
      origin: ["http://localhost:8787", "http://localhost:5173"],
    });
    expect(studioPasskeys(server("https://studio.example.com"), {})).toEqual({
      rpID: "studio.example.com",
      origin: "https://studio.example.com",
    });
    // Not a secure context, or not an RP ID: no passkeys.
    expect(studioPasskeys(server("http://studio.example.com"), {})).toBeUndefined();
    expect(studioPasskeys(server("https://192.0.2.10"), {})).toBeUndefined();
    expect(studioPasskeys(server(), { CLOUDHAL_PASSKEYS: "off" })).toBeUndefined();
  });

  it("cloudhal deploy pins passkeys to a custom Studio domain", () => {
    const admin = { name: "news", studioDir: "studio", main: "./worker.ts" };
    expect(adminWorkerConfig(admin).vars).not.toHaveProperty("CLOUDHAL_STUDIO_ORIGIN");
    expect(adminWorkerConfig({ ...admin, domain: "cms.example.com" }).vars).toMatchObject({
      CLOUDHAL_STUDIO_ORIGIN: "https://cms.example.com",
    });
  });
});
