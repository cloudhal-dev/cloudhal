/**
 * RFC-0047: the workerd self-host image's settings, config, bundle check, volume guard, first
 * site and generated secrets. The image itself (workerd on SeaweedFS) is covered by
 * scripts/docker-smoke.ts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DURABLE_OBJECTS } from "../../../scripts/release-bundle/standard.ts";
import { inCidr, resolveAdvertise } from "../src/selfhost/advertise.ts";
import { checkBundle, fetchBundle, readBundleManifest } from "../src/selfhost/bundle.ts";
import { FRONT_WORKER_SOURCE } from "../src/selfhost/front-worker.ts";
import { ensureBucket } from "../src/selfhost/s3.ts";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { baseUrlNote, readSettings, resolveSecretFiles } from "../src/selfhost/settings.ts";
import { claimDataDir, ensureFirstSite, NODE_VOLUME } from "../src/selfhost/start.ts";
import { prepareStore } from "../src/selfhost/store-prep.ts";
import { chooseWorkerd, OLD_CPU_MESSAGE, VA39_MESSAGE } from "../src/selfhost/workerd-binary.ts";
import { durableObjectKey, workerdConfig } from "../src/selfhost/workerd-config.ts";
import {
  bundle,
  cleanup,
  offlineDir,
  tmp,
  trustWorld,
  VERSION,
} from "./fixtures/release-deploy.ts";

afterAll(cleanup);

const parseEnv = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );

const ENV: Record<string, string> = {
  ...parseEnv(secretsEnv()),
  CLOUDHAL_S3_ENDPOINT: "http://seaweedfs:8333",
  CLOUDHAL_S3_BUCKET: "cloudhal",
  CLOUDHAL_CLUSTER_ADVERTISE: "cloudhal-0:7000",
};

describe("selfhost settings", () => {
  it("reads a generated .env with the store, and lists every missing value at once", () => {
    const s = readSettings(ENV);
    expect(s.siteId).toMatch(/^site_[0-9A-Z]{20}$/);
    expect(s.cluster).toEqual({
      key: ENV.CLOUDHAL_CLUSTER_KEY,
      address: "0.0.0.0:7000",
      advertise: "cloudhal-0:7000",
    });
    expect(s.s3).toEqual({
      endpoint: "http://seaweedfs:8333",
      bucket: "cloudhal",
      prefix: "",
      region: "us-east-1",
    });
    expect(s.ports).toEqual({ studio: 8787, site: 8788 });
    expect(readSettings({ ...ENV, CLOUDHAL_S3_PREFIX: "/a/b" }).s3.prefix).toBe("a/b/");

    let message = "";
    try {
      readSettings({ CLOUDHAL_BEHIND_PROXY: "1", CLOUDHAL_SITE_ID: "nope" });
    } catch (e) {
      message = (e as Error).message;
    }
    for (const want of [
      "BETTER_AUTH_SECRET (or BETTER_AUTH_SECRET_FILE) is not set",
      "CLOUDHAL_SETUP_TOKEN",
      "CLOUDHAL_CLUSTER_KEY: at least 32",
      "CLOUDHAL_S3_ENDPOINT is not set",
      "CLOUDHAL_S3_BUCKET is not set",
      "CLOUDHAL_SITE_ID: site_",
      "CLOUDHAL_BEHIND_PROXY=1 needs CLOUDHAL_BASE_URL",
    ])
      expect(message).toContain(want);
    expect(() => readSettings({ ...ENV, CLOUDHAL_PORT: "99999" })).toThrow(/CLOUDHAL_PORT/);
    // #750: the admin Worker's origin, so only an origin; a trailing slash is dropped
    for (const bad of [
      "studio.example.com",
      "https://studio.example.com/studio",
      "ftp://x.example",
    ])
      expect(() => readSettings({ ...ENV, CLOUDHAL_BASE_URL: bad }), bad).toThrow(
        /CLOUDHAL_BASE_URL: an http/,
      );
    const pinned = readSettings({ ...ENV, CLOUDHAL_BASE_URL: "https://studio.example.com/" });
    expect(pinned.baseUrl).toBe("https://studio.example.com");
    expect(baseUrlNote(pinned)).toBeUndefined();
    expect(baseUrlNote(readSettings(ENV))).toMatch(/CLOUDHAL_BASE_URL is not set.*forge/);
  });

  it("resolves secrets from _FILE, trims one final newline, and refuses a value set both ways", () => {
    const files: Record<string, string> = { "/run/secrets/auth": "from-a-file\n" };
    const read = (f: string) => {
      const v = files[f];
      if (v === undefined) throw new Error("ENOENT");
      return v;
    };
    const env = resolveSecretFiles(
      { BETTER_AUTH_SECRET_FILE: "/run/secrets/auth", OTHER: "x" },
      read,
    );
    expect(env.BETTER_AUTH_SECRET).toBe("from-a-file");
    expect(env.BETTER_AUTH_SECRET_FILE).toBeUndefined();
    expect(env.OTHER).toBe("x");
    expect(() =>
      resolveSecretFiles(
        { BETTER_AUTH_SECRET: "a", BETTER_AUTH_SECRET_FILE: "/run/secrets/auth" },
        read,
      ),
    ).toThrow(/both set/);
    expect(() => resolveSecretFiles({ AWS_SECRET_ACCESS_KEY_FILE: "/missing" }, read)).toThrow(
      /AWS_SECRET_ACCESS_KEY_FILE: cannot read/,
    );
  });

  it("takes the optional CLOUDHAL_UPLOAD_SECRET (RFC-0048) from _FILE, as empty when unset", () => {
    expect(ENV.CLOUDHAL_UPLOAD_SECRET).toMatch(/^[0-9a-f]{64}$/); // `secrets` generates it
    const { CLOUDHAL_UPLOAD_SECRET: _u, ...without } = ENV;
    const unset = resolveSecretFiles(without);
    expect(unset.CLOUDHAL_UPLOAD_SECRET).toBe("");
    expect(() => readSettings(unset)).not.toThrow();
    const fromFile = resolveSecretFiles(
      { ...without, CLOUDHAL_UPLOAD_SECRET_FILE: "/run/secrets/upload" },
      () => `${"u".repeat(40)}\n`,
    );
    expect(fromFile.CLOUDHAL_UPLOAD_SECRET).toBe("u".repeat(40));
    expect(() => readSettings({ ...ENV, CLOUDHAL_UPLOAD_SECRET: "short" })).toThrow(
      /CLOUDHAL_UPLOAD_SECRET: at least 32 characters/,
    );
    expect(readSettings({ ...ENV, CLOUDHAL_AGENT_UPLOADS: "off" }).adminVars).toMatchObject({
      CLOUDHAL_AGENT_UPLOADS: "off",
    });
  });

  it("passes RFC-0056's browser-agent vars to the site Worker only when set, and checks them (#550)", () => {
    expect(readSettings(ENV).siteVars).toEqual({});
    const token = "A".repeat(40);
    const map = JSON.stringify({ "www.example.com": token, "example.org": `${token}==` });
    expect(
      readSettings({ ...ENV, CLOUDHAL_WEBMCP: "on", CLOUDHAL_ORIGIN_TRIAL: token }).siteVars,
    ).toEqual({ CLOUDHAL_WEBMCP: "on", CLOUDHAL_ORIGIN_TRIAL: token });
    expect(readSettings({ ...ENV, CLOUDHAL_ORIGIN_TRIAL: map }).siteVars).toEqual({
      CLOUDHAL_ORIGIN_TRIAL: map,
    });
    expect(readSettings({ ...ENV, CLOUDHAL_WEBMCP: "off" }).adminVars).not.toHaveProperty(
      "CLOUDHAL_WEBMCP",
    );
    for (const [env, problem] of [
      [{ CLOUDHAL_WEBMCP: "yes" }, /CLOUDHAL_WEBMCP: on or off/],
      [{ CLOUDHAL_ORIGIN_TRIAL: "not a token" }, /CLOUDHAL_ORIGIN_TRIAL is not a token/],
      [{ CLOUDHAL_ORIGIN_TRIAL: "A".repeat(6145) }, /longer than 6144/],
      [{ CLOUDHAL_ORIGIN_TRIAL: "{nope" }, /not a JSON object/],
      [{ CLOUDHAL_ORIGIN_TRIAL: "[]" }, /is not a token/],
      [{ CLOUDHAL_ORIGIN_TRIAL: "{}" }, /names 1 to 50 hostnames/],
      [{ CLOUDHAL_ORIGIN_TRIAL: JSON.stringify({ "WWW.example.com": token }) }, /lower-case/],
      [{ CLOUDHAL_ORIGIN_TRIAL: JSON.stringify({ "example.com": 1 }) }, /\["example.com"\] is not/],
    ] as const)
      expect(() => readSettings({ ...ENV, ...env })).toThrow(problem);
  });
});

async function extracted() {
  const t = await trustWorld();
  const b = await bundle();
  const out = path.join(tmp("selfhost-bundle-"), "bundle");
  const lines: string[] = [];
  const manifest = await fetchBundle({
    version: VERSION,
    out,
    from: offlineDir(b, t),
    pinnedKeys: b.keys,
    trustRoots: t.roots,
    log: (l) => lines.push(l),
  });
  return { out, manifest, lines };
}

describe("selfhost cluster address", () => {
  const interfaces = {
    lo: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    eth0: [{ address: "10.0.0.7", family: "IPv4", internal: false }],
    eth1: [
      { address: "fe80::1", family: "IPv6", internal: false },
      { address: "10.231.0.12", family: "IPv4", internal: false },
    ],
  } as unknown as ReturnType<typeof import("node:os").networkInterfaces>;
  it("takes a name, the hostname, the first address or the first one in a network", () => {
    expect(resolveAdvertise(undefined, 7000, { hostname: "abc123" })).toBe("abc123:7000");
    expect(resolveAdvertise("cloudhal-0.peers", 7000)).toBe("cloudhal-0.peers:7000");
    expect(resolveAdvertise("cloudhal:7100", 7000)).toBe("cloudhal:7100");
    expect(resolveAdvertise("auto", 7000, { interfaces })).toBe("10.0.0.7:7000");
    expect(resolveAdvertise("auto:10.231.0.0/24", 7000, { interfaces })).toBe("10.231.0.12:7000");
    expect(() => resolveAdvertise("auto:192.168.0.0/16", 7000, { interfaces })).toThrow(/no such/);
    expect(() => resolveAdvertise("auto:10.0.0.0/33", 7000, { interfaces })).toThrow(/not an IPv4/);
    expect(inCidr("10.0.0.0/8")("10.255.1.2")).toBe(true);
    expect(inCidr("10.0.0.0/8")("11.0.0.1")).toBe(false);
    expect(inCidr("10.1.2.3")("10.1.2.3")).toBe(true);
  });
});

describe("selfhost front Worker (RFC-0047 §8)", () => {
  async function through(headers: Record<string, string>, trust: boolean) {
    const mod = (await import(
      `data:text/javascript,${encodeURIComponent(FRONT_WORKER_SOURCE)}`
    )) as {
      default: { fetch(r: Request, env: unknown): Promise<Response> | Response };
    };
    let seen: Request | undefined;
    const env = {
      ...(trust ? { TRUST_PROXY: true } : {}),
      NEXT: {
        fetch: (r: Request) => {
          seen = r;
          return new Response("ok");
        },
      },
    };
    await mod.default.fetch(new Request("http://studio/api/x", { headers }), env);
    return seen?.headers.get("cf-connecting-ip") ?? null;
  }
  it("removes a client's CF-Connecting-IP, and behind a proxy takes the last X-Forwarded-For hop", async () => {
    expect(await through({ "cf-connecting-ip": "1.2.3.4" }, false)).toBeNull();
    expect(await through({ "x-forwarded-for": "9.9.9.9" }, false)).toBeNull();
    expect(
      await through(
        { "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "6.6.6.6, 203.0.113.7" },
        true,
      ),
    ).toBe("203.0.113.7");
    expect(await through({ "x-forwarded-for": "2001:db8::1" }, true)).toBe("2001:db8::1");
    expect(await through({ "x-forwarded-for": "1.1.1.1, not-an-ip" }, true)).toBeNull();
    expect(await through({ "x-forwarded-for": "" }, true)).toBeNull();
    const started = performance.now();
    expect(await through({ "x-forwarded-for": `${"1,".repeat(100_000)}5.5.5.5` }, true)).toBeNull();
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("selfhost workerd choice", () => {
  const va39 = { status: 134, output: "MmapAligned() failed - unable to allocate with tag" };
  const ok = { status: 0, output: "workerd 2026-11-22" };
  it("takes the official build, falls back on a 39-bit kernel, and says why when it cannot", () => {
    expect(chooseWorkerd({ official: "w" }, () => ok).binary).toBe("w");
    const probe = (b: string) => (b === "w" ? va39 : ok);
    expect(chooseWorkerd({ official: "w", fallback: "/fb" }, probe, () => true)).toEqual({
      binary: "/fb",
      note: "39-bit kernel: using the tcmalloc-free community build of workerd",
    });
    expect(() => chooseWorkerd({ official: "w", fallback: "/fb" }, probe, () => false)).toThrow(
      VA39_MESSAGE,
    );
    expect(() =>
      chooseWorkerd({ official: "w" }, () => ({ status: null, signal: "SIGILL", output: "" })),
    ).toThrow(OLD_CPU_MESSAGE);
    expect(() => chooseWorkerd({ official: "w" }, () => ({ status: 1, output: "boom" }))).toThrow(
      /exit 1\): boom/,
    );
  });

  it("keeps the image's runtime entry free of the CLI's dependencies", () => {
    const dir = path.resolve(import.meta.dirname, "../src/selfhost");
    const seen = new Set<string>();
    const visit = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      const source = readFileSync(path.join(dir, file), "utf8");
      for (const m of source.matchAll(/^import (type )?[^;]*? from "([^"]+)";/gms)) {
        const [, typeOnly, spec] = m as unknown as [string, string | undefined, string];
        if (typeOnly) continue;
        if (spec.startsWith("./")) visit(spec.slice(2));
        else expect(spec, `${file} imports ${spec}`).toMatch(/^node:/);
      }
    };
    visit("main.ts");
    expect([...seen].sort()).toContain("workerd-binary.ts");
  });
});

describe("selfhost bucket at start", () => {
  const target = {
    endpoint: "http://store:8333",
    bucket: "b",
    key: "k",
    secret: "s",
    region: "us-east-1",
  };
  it("creates a missing bucket, leaves an existing one, and waits for the store", async () => {
    const real = globalThis.fetch;
    const methods: string[] = [];
    const answer = (byMethod: Record<string, number>) =>
      (async (_url: string | URL, init?: RequestInit) => {
        const m = init?.method ?? "GET";
        methods.push(m);
        return new Response("", { status: byMethod[m] ?? 404 });
      }) as typeof fetch;
    try {
      globalThis.fetch = answer({ HEAD: 404, PUT: 200 });
      expect(await ensureBucket(target)).toBe("created");
      globalThis.fetch = answer({ HEAD: 200 });
      expect(await ensureBucket(target)).toBe("exists");
      globalThis.fetch = answer({ HEAD: 403 });
      await expect(ensureBucket(target)).rejects.toThrow(/answered 403/);

      let calls = 0;
      globalThis.fetch = (async (_u: string | URL, init?: RequestInit) => {
        calls++;
        if (calls < 3) throw new Error("connect ECONNREFUSED");
        return new Response("", { status: (init?.method ?? "GET") === "GET" ? 200 : 200 });
      }) as typeof fetch;
      const log: string[] = [];
      const settings = readSettings({ ...ENV });
      await prepareStore(settings, ENV, (l) => log.push(l), { sleep: async () => {} });
      expect(calls).toBeGreaterThanOrEqual(4);
      await expect(
        prepareStore(settings, ENV, () => {}, {
          attempts: 2,
          sleep: async () => {},
        }).then(() => {
          globalThis.fetch = (async () => {
            throw new Error("down");
          }) as typeof fetch;
          return prepareStore(settings, ENV, () => {}, { attempts: 2, sleep: async () => {} });
        }),
      ).rejects.toThrow(/not ready \(down\)/);
      await prepareStore(settings, { ...ENV, AWS_ACCESS_KEY_ID: "" }, () => {});
    } finally {
      globalThis.fetch = real;
    }
    expect(methods.length).toBeGreaterThan(0);
  });
});

describe("selfhost bundle", () => {
  it("fetches, verifies and extracts a release, and checks its files at start", async () => {
    const { out, manifest, lines } = await extracted();
    expect(manifest.version).toBe(VERSION);
    expect(lines.join("\n")).toMatch(/verified v0\.9\.0/);
    expect(existsSync(path.join(out, "site/modules/entry.mjs"))).toBe(true);
    expect(existsSync(`${out}.download`)).toBe(false);
    expect((await checkBundle(out)).version).toBe(VERSION);
    await expect(fetchBundle({ version: VERSION, out })).rejects.toThrow(/exists/);

    writeFileSync(path.join(out, "admin/modules/worker.js"), "export default {};\n");
    writeFileSync(path.join(out, "site/assets/extra.js"), "alert(1)\n");
    await expect(checkBundle(out)).rejects.toThrow(
      /admin\/modules\/worker\.js changed[\s\S]*site\/assets\/extra\.js is not in the release/,
    );
  });
});

describe("selfhost workerd config", () => {
  it("serves both Workers as a cluster instance on the S3 store, with no local bucket store", async () => {
    const { out } = await extracted();
    const manifest = await readBundleManifest(out);
    const configDir = tmp("selfhost-run-");
    const settings = readSettings(ENV);
    const c = workerdConfig({ manifest, bundleDir: out, configDir, settings });
    expect(c).toContain('bucket = "s3://cloudhal/cluster"');
    expect(c).toContain('"aws_endpoint=http://seaweedfs:8333"');
    expect(c).toContain(`key = "${ENV.CLOUDHAL_CLUSTER_KEY}"`);
    expect(c).toContain('advertise = "cloudhal-0:7000"');
    expect(c).toContain('(name = "blobs", bucket = (path = "blobs"))');
    expect(c).not.toMatch(/bucket = \([^)]*localDisk/);
    expect(c).toContain('bundled = "/workerd/d1.js"');
    expect(c).toContain('moduleName = "cloudflare-internal:d1-api"');
    expect(c).toContain('props = (json = "{\\"bucket\\":\\"media\\"}")');
    expect(c).toContain('(name = "CRONS", json = "{\\"admin\\":[\\"* * * * *\\"]}")');
    expect(c).toContain('(name = "CLOUDHAL_SCHEDULER", text = "cron")');
    expect(c).toContain(`(name = "CLOUDHAL_SITE_ID", text = "${settings.siteId}")`);
    expect(c).toContain('(name = "BETTER_AUTH_SECRET", fromEnvironment = "BETTER_AUTH_SECRET")');
    expect(c).not.toContain(ENV.BETTER_AUTH_SECRET as string);
    // embed paths are relative to the config; the main module comes first
    const rel = path.relative(configDir, path.join(out, "site/modules/entry.mjs"));
    expect(c).toContain(`(name = "entry.mjs", esModule = embed ${JSON.stringify(rel)})`);
    // each socket serves a front Worker first; without a proxy it trusts no forwarded address
    expect(c).toContain('service = "admin-front")');
    expect(c).toContain('service = "site-front")');
    expect(c).toContain('(name = "NEXT", service = "admin-assets")');
    expect(c).not.toContain('(name = "TRUST_PROXY"');
    expect(c).not.toContain("tracing");

    const proxied = workerdConfig({
      manifest,
      bundleDir: out,
      configDir,
      settings: readSettings({
        ...ENV,
        CLOUDHAL_BEHIND_PROXY: "1",
        CLOUDHAL_BASE_URL: "https://studio.example.com",
        OTEL_EXPORTER_OTLP_ENDPOINT: "http://otel:4318/v1/traces",
        CLOUDHAL_AUTOMATIONS: "off",
        CLOUDHAL_WEBMCP: "on",
        CLOUDHAL_ORIGIN_TRIAL: "QUJD",
      }),
    });
    expect(proxied).toContain('forwardedProtoHeader = "X-Forwarded-Proto"');
    expect(proxied).toContain('(name = "TRUST_PROXY", json = "true")');
    expect(proxied).toContain('tracing = (otlp = "otlp")');
    expect(proxied).toContain('external = (address = "otel:4318"');
    expect(proxied).toContain('(name = "CLOUDHAL_AUTOMATIONS", text = "off")');
    // #550: the browser-agent vars go to the site Worker alone
    for (const binding of [
      '(name = "CLOUDHAL_WEBMCP", text = "on")',
      '(name = "CLOUDHAL_ORIGIN_TRIAL", text = "QUJD")',
    ]) {
      expect(c).not.toContain(binding);
      expect(proxied.split(binding)).toHaveLength(2);
    }
    // #750: the base URL reaches the admin Worker, once, only when set; every other line stays
    const pin = '(name = "CLOUDHAL_BASE_URL", text = "https://studio.example.com"),';
    expect(c).not.toContain("CLOUDHAL_BASE_URL");
    const pinned = workerdConfig({
      manifest,
      bundleDir: out,
      configDir,
      settings: { ...settings, baseUrl: "https://studio.example.com" },
    });
    const lines = pinned.split("\n");
    expect(lines.filter((l) => l.includes("CLOUDHAL_BASE_URL"))).toEqual([`        ${pin}`]);
    expect(lines.filter((l) => !l.includes("CLOUDHAL_BASE_URL"))).toEqual(c.split("\n"));
    const adminStart = pinned.indexOf('(name = "admin", worker');
    expect(pinned.indexOf(pin)).toBeGreaterThan(adminStart);
    expect(pinned.indexOf(pin)).toBeLessThan(pinned.indexOf('(name = "admin-assets", assets'));
    // RFC-0063: no Cloudflare limits on a bundle here.
    expect(c).toContain('(name = "CLOUDHAL_BUNDLE_LIMIT", text = "off")');
    // RFC-0060 §6: the admin Worker trusts no Host for passkeys here; `off` turns them off
    const mode = (v: string) => `(name = "CLOUDHAL_PASSKEYS", text = "${v}")`;
    expect(c.split(mode("pinned"))).toHaveLength(2);
    const off = workerdConfig({
      manifest,
      bundleDir: out,
      configDir,
      settings: { ...settings, passkeys: "off" },
    });
    expect(off.split(mode("off"))).toHaveLength(2);
    expect(off).not.toContain(mode("pinned"));
  });

  it("derives one Durable Object key per class, never from anything that changes", () => {
    expect(durableObjectKey("SchedulerClock")).toBe("cloudhal-scheduler-clock");
    expect(durableObjectKey("BuildRoom")).toBe("cloudhal-build-room");
    expect(() => durableObjectKey("not-a-class")).toThrow();
  });

  it("pins the live objects' keys (RFC-0058 §2): a changed key would start them empty", () => {
    expect(durableObjectKey("WorkspaceRoom")).toBe("cloudhal-workspace-room");
    expect(durableObjectKey("SiteLobby")).toBe("cloudhal-site-lobby");
    expect(DURABLE_OBJECTS.map((d) => durableObjectKey(d.className))).toEqual([
      "cloudhal-scheduler-clock",
      "cloudhal-build-room",
      "cloudhal-workspace-room",
      "cloudhal-site-lobby",
    ]);
  });
});

describe("selfhost start", () => {
  it("refuses a Node image volume and marks a new one as v2", async () => {
    const node = tmp("selfhost-node-");
    writeFileSync(path.join(node, "cloudhal.json"), "{}");
    await expect(claimDataDir(node, "0.11.0")).rejects.toThrow(NODE_VOLUME);

    const fresh = tmp("selfhost-data-");
    await claimDataDir(fresh, "0.11.0");
    expect(readFileSync(path.join(fresh, ".selfhost/first-version"), "utf8")).toBe("0.11.0\n");
    expect(existsSync(path.join(fresh, "do"))).toBe(true);
    // marked: a later cloudhal.json (a restored archive, say) no longer reads as a Node volume
    writeFileSync(path.join(fresh, "cloudhal.json"), "{}");
    await expect(claimDataDir(fresh, "0.11.1")).resolves.toBeUndefined();
    mkdirSync(path.join(fresh, "x"), { recursive: true });
  });

  it("creates the site under its id once Studio answers, and leaves an existing one alone", async () => {
    const settings = readSettings({ ...ENV, CLOUDHAL_SITE_NAME: "Ünlü Blog" });
    const calls: { url: string; method: string; body?: unknown }[] = [];
    let sites: { id: string }[] = [];
    let healthy = 0;
    const fake = (async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url, method, ...(init?.body ? { body: JSON.parse(init.body as string) } : {}) });
      if (url.endsWith("/api/health"))
        return new Response("", { status: healthy++ < 2 ? 503 : 200 });
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${ENV.CLOUDHAL_DEPLOY_TOKEN}`,
      );
      if (method === "GET") return Response.json({ sites });
      sites = [{ id: settings.siteId }];
      return Response.json({ site: { id: settings.siteId } }, { status: 201 });
    }) as typeof fetch;
    const log: string[] = [];
    const input = {
      settings,
      deployToken: ENV.CLOUDHAL_DEPLOY_TOKEN as string,
      fetch: fake,
      log: (l: string) => log.push(l),
      sleep: async () => {},
    };
    expect(await ensureFirstSite(input)).toBe(true);
    expect(calls.filter((c) => c.method === "POST")[0]?.body).toEqual({
      id: settings.siteId,
      name: "Ünlü Blog",
      slug: "unlu-blog",
      locale: "en",
    });
    expect(log.join("\n")).toContain("/login#setup=<CLOUDHAL_SETUP_TOKEN>");
    expect(log.join("\n")).not.toContain(ENV.CLOUDHAL_SETUP_TOKEN as string);
    expect(await ensureFirstSite(input)).toBe(false);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(1);
  });
});
