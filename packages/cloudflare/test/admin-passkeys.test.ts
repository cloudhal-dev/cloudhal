/** RFC-0060 §6 on the admin Worker: where passkeys work, from configuration or Cloudflare's routing. */
import { describe, expect, it } from "vitest";
import { adminOrigin } from "../src/admin-origin.ts";
import { type AdminPasskeyEnv, adminPasskeys, passkeyHost } from "../src/admin-passkeys.ts";

const at = (env: AdminPasskeyEnv & { CLOUDHAL_BASE_URL?: string }, href: string) => {
  const url = new URL(href);
  return adminPasskeys(env, adminOrigin(env, url));
};

describe("adminPasskeys (RFC-0060 §6)", () => {
  it("takes the routed host on Cloudflare", () => {
    expect(at({}, "https://studio.example.com/api/auth/x")).toEqual({
      rpID: "studio.example.com",
      origin: "https://studio.example.com",
    });
  });

  it("pins to CLOUDHAL_STUDIO_ORIGIN and offers none on another host", () => {
    const env = { CLOUDHAL_STUDIO_ORIGIN: "https://studio.example.com" };
    expect(at(env, "https://studio.example.com/")?.rpID).toBe("studio.example.com");
    expect(at(env, "https://admin.acct.workers.dev/")).toBeUndefined();
  });

  it("pins to CLOUDHAL_BASE_URL like everything else (#750)", () => {
    const env = { CLOUDHAL_BASE_URL: "https://cms.example.org" };
    expect(at(env, "https://cms.example.org/")?.origin).toBe("https://cms.example.org");
    expect(at(env, "https://admin.acct.workers.dev/")).toBeUndefined();
  });

  it("names the pinned host on every host of the Worker, and none where passkeys are off (P7)", () => {
    const host = (env: AdminPasskeyEnv & { CLOUDHAL_BASE_URL?: string }, href: string) =>
      passkeyHost(env, adminOrigin(env, new URL(href)));
    const env = { CLOUDHAL_STUDIO_ORIGIN: "https://studio.example.com" };
    expect(host(env, "https://admin.acct.workers.dev/")).toBe("studio.example.com");
    expect(host({}, "https://admin.acct.workers.dev/")).toBe("admin.acct.workers.dev");
    const off = { ...env, CLOUDHAL_PASSKEYS: "off" };
    expect(host(off, "https://studio.example.com/")).toBeUndefined();
    expect(host({ CLOUDHAL_PASSKEYS: "pinned" }, "http://localhost:8787/")).toBeUndefined();
  });

  it("on self-host counts only CLOUDHAL_BASE_URL, whatever Host the proxy forwards", () => {
    const pinned = { CLOUDHAL_PASSKEYS: "pinned" };
    expect(at(pinned, "https://evil.example/")).toBeUndefined();
    expect(at(pinned, "http://localhost:8787/")).toBeUndefined();
    const env = { ...pinned, CLOUDHAL_BASE_URL: "https://studio.internal.example" };
    expect(at(env, "http://10.0.0.5:8787/")).toEqual({
      rpID: "studio.internal.example",
      origin: "https://studio.internal.example",
    });
  });

  it("is off when asked, for a malformed pin, plain http beyond localhost or an IP address", () => {
    expect(at({ CLOUDHAL_PASSKEYS: "off" }, "https://studio.example.com/")).toBeUndefined();
    expect(at({ CLOUDHAL_STUDIO_ORIGIN: "studio" }, "https://studio.example.com/")).toBeUndefined();
    expect(
      at({ CLOUDHAL_STUDIO_ORIGIN: "https://studio.example.com/x" }, "https://studio.example.com/"),
    ).toBeUndefined();
    expect(at({}, "http://studio.example.com/")).toBeUndefined();
    expect(at({}, "https://192.0.2.10/")).toBeUndefined();
    expect(at({}, "http://localhost:8787/")).toEqual({
      rpID: "localhost",
      origin: "http://localhost:8787",
    });
  });
});
