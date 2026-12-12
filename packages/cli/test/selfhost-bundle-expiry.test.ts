/**
 * #643: self-host expires snapshot bundles as `cloudhal deploy` does on R2: the bucket's lifecycle
 * rules are merged into its configuration at start. What a store keeps anyway goes by the admin
 * Worker's retention sweep (RFC-0059 3a-C), which replaced the entrypoint's daily sweep. Against
 * fake stores; the image on SeaweedFS is covered by scripts/docker-smoke.ts in CI.
 */
import { BUNDLE_PREFIX } from "@cloudhal/core-ts";
import { afterEach, describe, expect, it } from "vitest";
import * as resources from "../src/commands/deploy/resources.ts";
import {
  BUNDLE_KEY_PREFIX,
  BUNDLE_LIFECYCLE_DAYS,
  BUNDLE_LIFECYCLE_RULE,
  bundleRule,
  bundleStorePrefix,
} from "../src/selfhost/bundle-expiry.ts";
import { ABORT_MPU, ensureLifecycle, withRule } from "../src/selfhost/lifecycle.ts";
import { ABORT_MPU_RULE, ABORT_MPU_RULE_ID } from "../src/selfhost/s3.ts";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { readSettings } from "../src/selfhost/settings.ts";
import { prepareStore } from "../src/selfhost/store-prep.ts";

const ENDPOINT = "http://store:8333";
const BUCKET = "b";
const TARGET = { endpoint: ENDPOINT, bucket: BUCKET, key: "k", secret: "s", region: "us-east-1" };
const PREFIX = "inst/";
const BUNDLES = "inst/cluster/v1/services/blobs/media/bundles/";
const RULES = [ABORT_MPU, { id: BUNDLE_LIFECYCLE_RULE, xml: bundleRule(PREFIX) }];
const ENV: Record<string, string> = {
  ...Object.fromEntries(
    secretsEnv()
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  ),
  CLOUDHAL_S3_ENDPOINT: ENDPOINT,
  CLOUDHAL_S3_BUCKET: BUCKET,
  CLOUDHAL_S3_PREFIX: "inst",
  CLOUDHAL_CLUSTER_ADVERTISE: "cloudhal-0:7000",
  AWS_ACCESS_KEY_ID: "k",
  AWS_SECRET_ACCESS_KEY: "s",
};

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

interface LifecycleStore {
  doc: string | undefined;
  readonly puts: { body: string; url: string; auth: string }[];
  readonly methods: string[];
}

/** A bucket's `?lifecycle` (and HEAD of the bucket): `getStatus` other than 200/404 is an error. */
function lifecycleStore(
  doc: string | undefined,
  o: { getStatus?: number; refuse?: (body: string) => boolean } = {},
): LifecycleStore {
  const store: LifecycleStore = { doc, puts: [], methods: [] };
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    store.methods.push(method);
    if (method === "HEAD") return new Response(null, { status: 200 });
    if (!String(url).endsWith("?lifecycle=")) return new Response("", { status: 400 });
    if (method === "GET") {
      if (o.getStatus !== undefined) return new Response("", { status: o.getStatus });
      return store.doc === undefined
        ? new Response("<Error><Code>NoSuchLifecycleConfiguration</Code></Error>", { status: 404 })
        : new Response(store.doc, { status: 200 });
    }
    const body = String(init?.body ?? "");
    const auth = new Headers(init?.headers).get("authorization") ?? "";
    store.puts.push({ body, url: String(url), auth });
    if (o.refuse?.(body))
      return new Response("<Error><Code>MalformedXML</Code></Error>", { status: 400 });
    store.doc = body;
    return new Response("", { status: 200 });
  }) as typeof fetch;
  return store;
}

describe("self-host bundle expiry: constants", () => {
  it("shares the rule with cloudhal deploy and the prefix with core-ts", () => {
    expect(BUNDLE_KEY_PREFIX).toBe(BUNDLE_PREFIX);
    expect(resources.BUNDLE_LIFECYCLE_RULE).toBe(BUNDLE_LIFECYCLE_RULE);
    expect(resources.BUNDLE_LIFECYCLE_DAYS).toBe(BUNDLE_LIFECYCLE_DAYS);
    expect(BUNDLE_LIFECYCLE_DAYS).toBe(30);
    expect(bundleStorePrefix("")).toBe("cluster/v1/services/blobs/media/bundles/");
    expect(bundleStorePrefix(PREFIX)).toBe(BUNDLES);
    expect(bundleRule("a&b/")).toBe(
      `<Rule><ID>cloudhal-bundles</ID><Filter><Prefix>a&amp;b/cluster/v1/services/blobs/media/bundles/</Prefix></Filter><Status>Enabled</Status><Expiration><Days>30</Days></Expiration></Rule>`,
    );
  });
});

describe("self-host lifecycle rules", () => {
  it("writes both rules to a bucket without a configuration, then keeps them", async () => {
    const store = lifecycleStore(undefined);
    expect(await ensureLifecycle(TARGET, RULES)).toEqual({
      added: [ABORT_MPU_RULE_ID, BUNDLE_LIFECYCLE_RULE],
      refused: [],
    });
    expect(store.puts.map((p) => p.url)).toEqual([
      "http://store:8333/b?lifecycle=",
      "http://store:8333/b?lifecycle=",
    ]);
    expect(store.puts[1]?.auth).toMatch(
      /^AWS4-HMAC-SHA256 Credential=k\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=content-md5;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
    expect(store.doc).toBe(
      `<LifecycleConfiguration>${ABORT_MPU_RULE}${bundleRule(PREFIX)}</LifecycleConfiguration>`,
    );
    expect(store.doc).toContain(`<Prefix>${BUNDLES}</Prefix>`);

    store.methods.length = 0;
    expect(await ensureLifecycle(TARGET, RULES)).toEqual({ added: [], refused: [] });
    expect(store.methods).toEqual(["GET"]);
  });

  it("adds only what is missing to the bucket's own rules and sends those back unchanged", async () => {
    const own =
      '<?xml version="1.0" encoding="UTF-8"?>\n<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Rule><ID>logs</ID><Filter><Prefix>logs/</Prefix></Filter><Status>Enabled</Status><Expiration><Days>7</Days></Expiration></Rule><Rule><ID>parts</ID><Filter></Filter><Status>Enabled</Status><AbortIncompleteMultipartUpload><DaysAfterInitiation>3</DaysAfterInitiation></AbortIncompleteMultipartUpload></Rule></LifecycleConfiguration>';
    const store = lifecycleStore(own);
    expect(await ensureLifecycle(TARGET, RULES)).toEqual({
      added: [BUNDLE_LIFECYCLE_RULE],
      refused: [],
    });
    expect(store.puts).toHaveLength(1);
    const close = own.lastIndexOf("</LifecycleConfiguration>");
    expect(store.doc).toBe(`${own.slice(0, close)}${bundleRule(PREFIX)}</LifecycleConfiguration>`);
  });

  it("keeps the rules a store takes when it refuses another, and never fails", async () => {
    const store = lifecycleStore(undefined, {
      refuse: (body) => body.includes("<AbortIncompleteMultipartUpload>"),
    });
    expect(await ensureLifecycle(TARGET, RULES)).toEqual({
      added: [BUNDLE_LIFECYCLE_RULE],
      refused: [ABORT_MPU_RULE_ID],
    });
    expect(store.doc).toBe(
      `<LifecycleConfiguration>${bundleRule(PREFIX)}</LifecycleConfiguration>`,
    );

    const broken = lifecycleStore("<LifecycleConfiguration><Rule><ID>x</ID></Rule>");
    expect(await ensureLifecycle(TARGET, RULES)).toEqual({
      added: [],
      refused: [ABORT_MPU_RULE_ID, BUNDLE_LIFECYCLE_RULE],
    });
    expect(broken.puts).toEqual([]);

    const unsupported = lifecycleStore(undefined, { getStatus: 501 });
    expect((await ensureLifecycle(TARGET, RULES)).refused).toHaveLength(2);
    expect(unsupported.methods).toEqual(["GET"]);
  });

  it("starts a configuration that has no rule over", () => {
    const fresh = `<LifecycleConfiguration><Rule/></LifecycleConfiguration>`;
    expect(withRule(undefined, "<Rule/>")).toBe(fresh);
    expect(withRule("", "<Rule/>")).toBe(fresh);
    expect(withRule('<LifecycleConfiguration xmlns="x"/>', "<Rule/>")).toBe(fresh);
    expect(withRule("<LifecycleConfiguration></LifecycleConfiguration>", "<Rule/>")).toBe(fresh);
  });

  it("logs the rules at start and warns, without failing, when the store refuses them", async () => {
    const settings = readSettings(ENV);
    const log: string[] = [];
    lifecycleStore(undefined);
    await prepareStore(settings, ENV, (l) => log.push(l), { sleep: async () => {} });
    expect(log).toEqual([
      "selfhost: the bucket now aborts incomplete multipart uploads after a day",
      "selfhost: the bucket now expires snapshot bundles after 30 days",
    ]);

    log.length = 0;
    lifecycleStore(undefined, { getStatus: 501 });
    await prepareStore(settings, ENV, (l) => log.push(l), { sleep: async () => {} });
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(
      /could not add the bucket's lifecycle rule\(s\) cloudhal-abort-incomplete-multipart, cloudhal-bundles; .*retention sweep \(CLOUDHAL_GC\)/,
    );

    log.length = 0;
    globalThis.fetch = (async (_u: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") return new Response(null, { status: 200 });
      throw new Error("connect ECONNRESET");
    }) as typeof fetch;
    await prepareStore(settings, ENV, (l) => log.push(l), { sleep: async () => {} });
    expect(log[0]).toMatch(/could not add/);

    const off = lifecycleStore(undefined);
    await prepareStore(settings, { ...ENV, CLOUDHAL_S3_LIFECYCLE: "off" }, () => {});
    expect(off.methods).toEqual(["HEAD"]);
  });
});
