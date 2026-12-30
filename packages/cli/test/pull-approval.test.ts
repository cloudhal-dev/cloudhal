/**
 * RFC-0064 step 4 (#1016): `cloudhal pull` where nobody holds the deployment token. The deployment
 * is the real API with accounts over SQLite, and the "browser" is the Owner's session, which posts
 * the approval as Studio's page does and follows it to the command's port.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createApi } from "@cloudhal/api";
import { createAuthFor } from "@cloudhal/api/auth/node";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type PullOptions, pullSite } from "../src/commands/pull.ts";
import { init, readProjectConfig } from "../src/index.ts";
import { removeTempDirs, tempDir } from "./site-fixture.ts";

const ADMIN = "https://studio.example.com";
const TOKEN = "deploy-token-for-tests-0123456789abcdef";
const INIT = { "content-type": "application/json", origin: ADMIN };

type App = ReturnType<typeof createApi>;
let config: string;
let siteId: string;
let app: App;
let store: Awaited<ReturnType<typeof openLocalStore>>;
let cookie: string;
let dir: string;
let log: string[];
let seen: string[];

/** The deployment, as the command reaches it. */
const online = (async (input: URL | RequestInfo, init?: RequestInit) => {
  const url = new URL(String(input));
  seen.push(`${init?.method ?? "GET"} ${url.pathname}`);
  init?.signal?.throwIfAborted();
  return app.request(url.toString(), init);
}) as typeof fetch;

const running = async () => {
  const res = await app.request(`${ADMIN}/api/sites/${siteId}/export-grants`, {
    headers: { cookie },
  });
  return ((await res.json()) as { grants: unknown[] }).grants;
};

/** Studio's page: the Owner approves, and the browser goes to the command. */
const approves = async (page: string) => {
  const q = new URL(page).searchParams;
  const res = await app.request(`${ADMIN}/api/sites/${q.get("site")}/export-grants`, {
    method: "POST",
    headers: { ...INIT, cookie },
    body: JSON.stringify({ challenge: q.get("challenge") }),
  });
  const { code } = (await res.json()) as { code: string };
  return goBack(page, { code });
};
const goBack = async (page: string, answer: Record<string, string>) => {
  const q = new URL(page).searchParams;
  const query = new URLSearchParams({ state: String(q.get("state")), ...answer });
  return fetch(`http://127.0.0.1:${q.get("port")}/?${query}`);
};

const pull = (options: Partial<PullOptions> & { page?: (url: string) => unknown } = {}) => {
  const { page = approves, ...rest } = options;
  return pullSite({
    projectDir: dir,
    approve: "needed",
    fetch: online,
    log: (l) => log.push(l),
    approval: { open: (url) => void page(url) },
    ...rest,
  });
};

/** The site as the project here holds it. */
const copied = async () => {
  const local = await openLocalStore(path.join(dir, ".cloudhal"));
  try {
    return (await local.store.getSite(siteId))?.name;
  } finally {
    await local.close();
  }
};

const holds = async (token: string) => {
  await mkdir(path.join(dir, ".cloudhal/deploy"), { recursive: true });
  await writeFile(
    path.join(dir, ".cloudhal/deploy/secrets.json"),
    JSON.stringify({ CLOUDHAL_DEPLOY_TOKEN: token }),
  );
};

beforeAll(async () => {
  const origin = path.join(await tempDir("cloudhal-approval-"), "site");
  await init({ dir: origin, name: "Approved Site" });
  siteId = (await readProjectConfig(origin)).siteId;
  config = JSON.stringify({
    ...(JSON.parse(await readFile(path.join(origin, "cloudhal.json"), "utf8")) as object),
    domains: { studio: "studio.example.com" },
  });
  store = await openLocalStore(path.join(origin, ".cloudhal"));
  const auth = await createAuthFor({ dataDir: store.dataDir, baseURL: ADMIN });
  app = createApi({
    store: store.store,
    resolveActor: auth.resolveActor,
    resolvePrincipal: auth.resolvePrincipal,
    authHandler: auth.handler,
    staff: auth.staff,
    admin: { deployToken: TOKEN, storage: { sql: store.sql, blobs: store.blobs } },
  });
  const res = await app.request(`${ADMIN}/api/auth/sign-up/email`, {
    method: "POST",
    headers: INIT,
    body: JSON.stringify({
      name: "Ada\u001b[31m",
      email: "ada@example.test",
      password: "correct horse battery staple",
    }),
  });
  expect(res.status).toBe(200);
  cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}, 60_000);

beforeEach(async () => {
  dir = path.join(await tempDir("cloudhal-clone-"), "clone");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "cloudhal.json"), config);
  log = [];
  seen = [];
});

afterAll(async () => {
  await store.close();
  await removeTempDirs();
});

describe("cloudhal pull with the Owner's approval", { timeout: 30_000 }, () => {
  it("asks in a fresh clone, copies the site and ends the token", async () => {
    let answer: Response | undefined;
    await pull({
      page: async (url) => {
        answer = await approves(url);
      },
    });
    expect(await copied()).toBe("Approved Site");
    const said = log.join("\n");
    expect(said).toContain("No deployment token here.");
    // The address comes from cloudhal.json, and the name cannot colour the terminal.
    expect(said).toContain(`${ADMIN}/pull/approve?site=${siteId}`);
    expect(said).toContain("Approved by Ada[31m. Reading the site …");
    expect(await answer?.text()).toContain("go back to the terminal");
    expect(seen.at(-1)).toBe("DELETE /api/export-grants/current");
    expect(await running()).toEqual([]);
    // Neither the code nor the token is printed or kept.
    expect(said).not.toMatch(/chxc?_/);
    for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue;
      const bytes = await readFile(path.join(file.parentPath, file.name));
      expect(bytes.includes("chx_"), file.name).toBe(false);
    }
  });

  it("asks when the deployment refuses the token here, and not when it takes it", async () => {
    await holds("an-old-token-0123456789abcdef0123456789");
    await pull();
    expect(log.join("\n")).toContain("refuses the deployment token here");
    expect(await copied()).toBe("Approved Site");
    log = [];
    seen = [];
    await holds(TOKEN);
    await pull({ replace: true });
    expect(seen.some((s) => s.includes("export-grants"))).toBe(false);
    await pull({ replace: true, approve: "always" });
    expect(seen).toContain("POST /api/export-grants/redeem");
  });

  it("asks nobody in a script, and names --approve", async () => {
    const script = { projectDir: dir, fetch: online };
    await expect(pullSite(script)).rejects.toThrow(/no deployment token.*--approve/s);
    await holds("an-old-token-0123456789abcdef0123456789");
    await expect(pullSite(script)).rejects.toThrow(/pull failed \(401\).*--approve/s);
    expect(seen.some((s) => s.includes("export-grants"))).toBe(false);
  });

  it("ignores an answer that is not to its question", async () => {
    const statuses: number[] = [];
    await pull({
      page: async (url) => {
        for (const wrong of [
          { state: "x".repeat(32), code: "chxc_other" },
          { state: "é", code: "chxc_other" },
          { error: "something_else" },
        ])
          statuses.push((await goBack(url, wrong)).status);
        statuses.push(
          (await fetch(`http://127.0.0.1:${new URL(url).searchParams.get("port")}/x`)).status,
        );
        await approves(url);
      },
    });
    expect(statuses).toEqual([404, 404, 404, 404]);
    expect(await copied()).toBe("Approved Site");
  });

  it("copies nothing when it is cancelled, late, stopped or answered with a bad code", async () => {
    const page = (answer: Record<string, string>) => (url: string) => goBack(url, answer);
    await expect(pull({ page: page({ error: "access_denied" }) })).rejects.toThrow(
      "the copy was cancelled in Studio. Nothing was copied.",
    );
    await expect(pull({ page: page({ code: "chxc_wrong" }) })).rejects.toThrow(
      /the approval was not accepted \(400\).*Nothing was copied/,
    );
    await expect(pull({ approval: { open: () => {}, timeoutMs: 20 } })).rejects.toThrow(
      /nobody approved the copy within 10 minutes/,
    );
    const stop = new AbortController();
    await expect(pull({ page: () => stop.abort(), signal: stop.signal })).rejects.toThrow(
      "stopped. Nothing was copied.",
    );
    expect(await readdir(dir)).toEqual(["cloudhal.json"]);
  });

  it("ends the token when the pull fails or is stopped half-way", async () => {
    const stop = new AbortController();
    const breaks = (async (input: URL | RequestInfo, init?: RequestInit) => {
      if (String(input).includes("/export/nodes")) stop.abort();
      return online(input, init);
    }) as typeof fetch;
    await expect(pull({ fetch: breaks, signal: stop.signal })).rejects.toThrow(/pull stopped/);
    expect(seen.at(-1)).toBe("DELETE /api/export-grants/current");
    expect(await running()).toEqual([]);
    expect(await copied()).toBeUndefined();
  });

  it("says so when the deployment takes no approvals or has no known address", async () => {
    const older = (async () => Response.json({ ok: true })) as unknown as typeof fetch;
    await expect(pull({ fetch: older })).rejects.toThrow(/needs Cloudhal 0\.21\.0 or later/);
    await writeFile(
      path.join(dir, "cloudhal.json"),
      JSON.stringify({ ...(JSON.parse(config) as object), domains: undefined }),
    );
    await expect(pull()).rejects.toThrow(/pass Studio's address with --admin-url/);
  });
});
