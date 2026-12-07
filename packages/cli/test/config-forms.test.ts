/**
 * #513: `cloudhal.json` `forms`, checked when the config is read, and what it becomes on the site
 * Worker: `FORMS_EMAIL` locked to the sender (and to `mailTo`), `FORMS_CONFIRM_EMAIL` locked to the
 * sender only, `FORMS_RL`, and `CLOUDHAL_FORMS_FROM`. Without it the Worker gets none of them.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { rateLimitNamespaceId, siteWorkerConfig } from "../src/cloudflare/config.ts";
import { formsDeployment, formsResult } from "../src/commands/deploy/settings.ts";
import { readProjectConfig } from "../src/config.ts";
import { parseFormsConfig } from "../src/config-forms.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true });
});

async function configWith(extra: Record<string, unknown>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-forms-cfg-"));
  dirs.push(dir);
  await writeFile(
    path.join(dir, "cloudhal.json"),
    JSON.stringify({ siteId: "site_abcdefgh", ...extra }),
  );
  return dir;
}

const NAMES = { name: "news", siteId: "site_abcdefgh" };

describe("cloudhal.json forms (#513)", () => {
  it("reads the block, and nothing when absent", async () => {
    expect((await readProjectConfig(await configWith({}))).forms).toBeUndefined();
    const forms = {
      mailFrom: " forms@example.com ",
      mailTo: ["a@example.com", "a@example.com", "b@example.com"],
      newsletter: true,
      rateLimit: { limit: 5 },
    };
    expect((await readProjectConfig(await configWith({ forms }))).forms).toEqual({
      mailFrom: "forms@example.com",
      mailTo: ["a@example.com", "b@example.com"],
      newsletter: true,
      rateLimit: { limit: 5 },
    });
    expect(parseFormsConfig({ rateLimit: true })).toEqual({ rateLimit: true });
  });

  it("refuses a value that is there but wrong, at config load", async () => {
    for (const [forms, message] of [
      ["on", "forms must be an object"],
      [{ mailFrom: "Forms <forms@example.com>" }, "forms.mailFrom must be a plain address"],
      [{ mailFrom: "forms@example.com", mailTo: [] }, "forms.mailTo must list 1 to 50"],
      [{ mailFrom: "forms@example.com", mailTo: ["nope"] }, "forms.mailTo must list 1 to 50"],
      [{ mailFrom: "forms@example.com", newsletter: "yes" }, "forms.newsletter must be true"],
      [{ newsletter: true }, "need forms.mailFrom"],
      [{ mailTo: ["a@example.com"] }, "need forms.mailFrom"],
    ] as const)
      await expect(readProjectConfig(await configWith({ forms }))).rejects.toThrow(message);
  });

  it("binds mail locked to the sender, newsletters to no recipient, and the post limit", () => {
    const f = formsDeployment(
      {
        forms: {
          mailFrom: "forms@example.com",
          mailTo: ["owner@example.com"],
          newsletter: true,
          rateLimit: true,
        },
      },
      "news",
    );
    const site = siteWorkerConfig({ ...NAMES, ...(f ? { forms: f } : {}) });
    expect(site.send_email).toEqual([
      {
        name: "FORMS_EMAIL",
        allowed_sender_addresses: ["forms@example.com"],
        allowed_destination_addresses: ["owner@example.com"],
      },
      { name: "FORMS_CONFIRM_EMAIL", allowed_sender_addresses: ["forms@example.com"] },
    ]);
    expect(site.ratelimits).toEqual([
      {
        name: "FORMS_RL",
        namespace_id: rateLimitNamespaceId("news", "forms"),
        simple: { limit: 10, period: 60 },
      },
    ]);
    expect(site.vars).toMatchObject({ CLOUDHAL_FORMS_FROM: "forms@example.com" });
    expect(rateLimitNamespaceId("news", "forms")).not.toBe(
      rateLimitNamespaceId("news", "comments"),
    );
    expect(formsResult({ forms: { mailFrom: "forms@example.com" } }, "news")).toEqual({
      forms: { mail: "forms@example.com", recipients: "any" },
    });
  });

  it("adds nothing without the block, or with only a rate limit", () => {
    const bare = siteWorkerConfig(NAMES);
    expect(bare).not.toHaveProperty("send_email");
    expect(bare.vars).not.toHaveProperty("CLOUDHAL_FORMS_FROM");
    expect(formsDeployment({}, "news")).toBeUndefined();
    expect(formsResult({}, "news")).toEqual({});
    const limited = siteWorkerConfig({
      ...NAMES,
      forms: formsDeployment({ forms: { rateLimit: { limit: 3 } } }, "news") as never,
    });
    expect(limited).not.toHaveProperty("send_email");
    expect(limited.ratelimits?.[0]).toMatchObject({ name: "FORMS_RL", simple: { limit: 3 } });
  });
});
