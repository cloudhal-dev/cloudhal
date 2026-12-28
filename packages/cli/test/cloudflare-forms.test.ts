/**
 * RFC-0057 §5 on real workerd (wrangler's test harness): reader forms on the Site Worker.
 *
 * #514: a published page holding a Form on a site whose protection is Turnstile draws the widget's
 * site key for `form.1.js` and is served with Turnstile's CSP; other pages keep the site's own. A
 * post with a token is answered as a Turnstile post (without a stored secret it fails closed,
 * siteverify is never asked), and a post with no proof is refused, never taken as `no-script`.
 *
 * #513: the Worker is configured as `cloudhal deploy` writes `cloudhal.json` `forms` (`FORMS_EMAIL`
 * locked to the sender, `CLOUDHAL_FORMS_FROM`), and a mailbox destination's message goes through
 * the binding as Email Service takes it (base64 attachment, `X-` headers): the post is delivered.
 */
import { mkdtemp, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { issueChallenge } from "@cloudhal/comments";
import type { Site } from "@cloudhal/core-contracts";
import { copySite, SiteGraphStore } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { deriveFormKeys } from "@cloudhal/forms";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { TEST_FORMS_KEY } from "@cloudhal/forms/testing";
import { migrate, migrations } from "@cloudhal/storage";
import { D1Driver } from "@cloudhal/storage/d1";
import { R2BlobStore } from "@cloudhal/storage/r2";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { buildSiteWorker } from "../src/cloudflare/build.ts";
import { siteConfigPath, siteWorkerConfig, writeWranglerConfig } from "../src/cloudflare/config.ts";
import { init, readProjectConfig, snapshot } from "../src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const STARTER_NODE_MODULES = path.resolve(here, "../../../starters/blog/node_modules");
const PREVIEW_SECRET = "forms-test-preview-secret-32-bytes!!!!";
const PURGE_TOKEN = "forms-test-purge-token";
const HOST = "edge.example";
const SITE_KEY = "0x4AAAAAAAformtest";
const PATH = "/write-to-us";
const FROM = "forms@edge.example";
const human = { kind: "human" as const, id: "user_cfforms0001", name: "Halil" };

describe("Site Worker reader forms on workerd (RFC-0057 §5)", () => {
  let tmp: string;
  let projectDir: string;
  let siteId: string;
  let ref: string;
  let forms: SqlFormStore;
  let harness: ReturnType<typeof createTestHarness>;
  let ip = 10;
  /** A fresh client address per post (the isolate's limiter counts per client). */
  const nextIp = () => `198.51.100.${ip++}`;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-cf-forms-"));
    projectDir = path.join(tmp, "site");
    siteId = (await init({ dir: projectDir, name: "Asking Site" })).siteId;
    await symlink(STARTER_NODE_MODULES, path.join(projectDir, "node_modules"), "dir");
    await snapshot({ projectDir, label: "local v1", publish: true });
    const base = siteWorkerConfig({
      name: "forms-test",
      siteId,
      databaseId: "00000000-0000-0000-0000-00000000f0f5",
      // what `cloudhal.json` `forms: { mailFrom }` gives the site Worker (#513)
      forms: { mail: { from: FROM } },
    });
    await writeWranglerConfig(
      siteConfigPath(projectDir),
      { ...base, vars: { ...base.vars, CLOUDHAL_SITE_HOSTS: HOST } },
      "test",
    );
    const { configPath: config } = await buildSiteWorker(projectDir);
    harness = createTestHarness({
      root: projectDir,
      workers: [
        {
          configPath: config,
          secrets: {
            CLOUDHAL_PREVIEW_SECRET: PREVIEW_SECRET,
            CLOUDHAL_PURGE_TOKEN: PURGE_TOKEN,
            CLOUDHAL_FORMS_KEY: TEST_FORMS_KEY,
          },
        },
      ],
    });
    await harness.listen();
    const env = (await harness.getWorker().getEnv()) as { DB: D1Database; BLOBS: R2Bucket };
    const sql = new D1Driver(env.DB);
    const target = { sql, blobs: new R2BlobStore(env.BLOBS) };
    await migrate(sql, migrations);
    const cfg = await readProjectConfig(projectDir);
    const local = await openLocalStore(path.join(projectDir, cfg.dataDir));
    await copySite(local, target, siteId);
    await local.close();
    // the Worker under test draws this release's catalog (Form and TextArea are 1.2)
    const remote = new SiteGraphStore({ ...target, catalog: CATALOG_SUPPORTED });
    // A contact Form asking nothing personal (no notice needed), published.
    const { page } = await remote.createPage(
      (await remote.getSite(siteId)) as Site,
      {
        siteId,
        path: PATH,
        title: "Write to us",
        locale: "en",
        status: "published",
        sections: [
          {
            id: "sec_formtest01",
            kind: "surface",
            catalog: "blog@1",
            components: [
              { id: "root", component: "Stack", children: ["f"] },
              {
                id: "f",
                component: "Form",
                props: {
                  purpose: "contact",
                  submitLabel: "Send",
                  successMessage: "Thanks.",
                  privacyHref: "/privacy",
                },
                children: ["msg"],
              },
              {
                id: "msg",
                component: "TextArea",
                props: { label: "Message", name: "message", required: true },
              },
            ],
          },
        ],
      } as never,
    );
    ref = `${page.id}:sec_formtest01:f`;
    const snap = await remote.createSnapshot(siteId, { actor: human, reason: "publish" });
    await remote.publish((await remote.getSite(siteId)) as Site, snap.id);
    forms = new SqlFormStore(sql);
    await forms.putSettings(
      siteId,
      { enabled: true, protection: "turnstile", turnstileSiteKey: SITE_KEY },
      0,
      human.id,
    );
  });

  afterAll(async () => {
    await harness?.close();
    await rm(tmp, { recursive: true, force: true });
  });

  const get = (p: string, init?: Parameters<typeof harness.fetch>[1]) =>
    harness.getWorker().fetch(`https://${HOST}${p}`, init) as unknown as Promise<Response>;
  const post = (body: Record<string, string>) =>
    get("/__cloudhal/forms", {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "sec-fetch-site": "same-origin",
        "cf-connecting-ip": nextIp(),
      },
      body: JSON.stringify(body),
    });

  it("draws the Turnstile site key and widens the CSP only on the Form's page (#514)", async () => {
    const res = await get(PATH);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`data-ch-turnstile="${SITE_KEY}"`);
    expect(html).toMatch(/\/_cloudhal\/form\.\d+\.js/);
    const csp = res.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("script-src 'self' https://challenges.cloudflare.com;");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com;");
    expect(csp).toContain("form-action 'self'");
    const about = await get("/about");
    expect(about.headers.get("content-security-policy")).not.toContain("challenges.cloudflare.com");
  });

  it("answers a token as Turnstile and a post without a proof as refused (#514)", async () => {
    const message = { _form: ref, _id: "fsub_abcdefghijklmnopqrst", message: "Hello there" };
    // without a stored Turnstile secret the post fails closed (siteverify is never asked)
    const token = await post({ ...message, _turnstile: "t" });
    expect(token.status).toBe(503);
    expect(await token.json()).toMatchObject({ error: "try_again" });
    // a script post always carries a proof: none is refused, never taken as no-script
    const bare = await post(message);
    expect(bare.status).toBe(403);
    expect(await bare.json()).toMatchObject({ error: "script_required" });
  });

  it("delivers a mailbox destination's message through FORMS_EMAIL (#513)", async () => {
    const before = await forms.settings(siteId);
    await forms.putSettings(
      siteId,
      {
        protection: "pow",
        destinations: [
          {
            id: "dst_0123456789AB",
            provider: "mailbox",
            label: "Inbox",
            forms: "all",
            to: ["owner@edge.example"],
          },
        ],
      },
      before.rev,
      human.id,
    );
    // a settings change purges the site, which also drops the isolate's memoised settings
    const purged = await get("/__cloudhal/purge", {
      method: "POST",
      headers: { authorization: `Bearer ${PURGE_TOKEN}` },
    });
    expect(purged.status, await purged.clone().text()).toBe(200);
    const keys = await deriveFormKeys(TEST_FORMS_KEY);
    const { challenge } = await issueChallenge(keys.pow, {
      siteId,
      target: ref,
      kind: "form",
      bits: 0,
      now: new Date(Date.now() - 10_000),
    });
    const res = await post({
      _form: ref,
      _id: "fsub_mailboxtest00000000",
      _challenge: challenge,
      _solution: "0",
      message: "Hello, şöyle ✓",
    });
    expect(res.status, await res.clone().text()).toBe(201);
    expect(await res.json()).toMatchObject({ status: "received" });
  });
});
