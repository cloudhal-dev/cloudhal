/**
 * #414: the startup guard against cluster records of a workerd before 1.20261202.1 (`own.json`)
 * and `migrate-bucket`, against an in-memory S3 store. The real images on SeaweedFS (the previous
 * release's, then this one's) are covered by scripts/upgrade-smoke.ts in CI.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  bothRecordsMessage,
  GUARD_SKIPPED,
  guardBucket,
  NO_STATIC_KEYS,
  oldRecordsMessage,
} from "../src/selfhost/bucket-guard.ts";
import { migrateBucket } from "../src/selfhost/bucket-migrate.ts";
import { clusterRoot, scanObjectRecords } from "../src/selfhost/cluster-records.ts";
import { migrateAtStart, runMigrateBucket } from "../src/selfhost/migrate-command.ts";
import { decodeXml, xmlTags } from "../src/selfhost/s3-list.ts";
import { secretsEnv } from "../src/selfhost/secrets.ts";
import { readSettings } from "../src/selfhost/settings.ts";
import { type FakeS3, fakeS3 } from "./fixtures/fake-s3.ts";

const ENDPOINT = "http://store:8333";
const BUCKET = "cloudhal";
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
const ROOT = "inst/cluster/v1/";
const TARGET = { endpoint: ENDPOINT, bucket: BUCKET, key: "k", secret: "s", region: "us-east-1" };
const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const record = (epoch: number) => JSON.stringify({ node: "0f".repeat(16), epoch, from: epoch });
/** Objects `do/ns/<a>` with logs and snapshots beside their record, as workerd writes them. */
function seed(s: FakeS3, actors: Record<string, ("own" | "leader")[]>): void {
  for (const [actor, records] of Object.entries(actors)) {
    const dir = `${ROOT}do/nsHash_-A/${actor}`;
    s.objects.set(`${dir}/log/1/00000001`, "frame");
    s.objects.set(`${dir}/snapshot/1/db`, "snap");
    for (const r of records) s.objects.set(`${dir}/${r}.json`, record(r === "own" ? 3 : 4));
  }
}
const lease = (s: FakeS3, node: string, expiresMs: number | string) =>
  s.objects.set(
    `${ROOT}nodes/${node}.json`,
    typeof expiresMs === "string"
      ? expiresMs
      : JSON.stringify({ node, address: `${node}:7000`, expires_ms: expiresMs, instance: 1 }),
  );

let store: FakeS3 | undefined;
function open(o: Parameters<typeof fakeS3>[2] = {}): FakeS3 {
  store = fakeS3(ENDPOINT, BUCKET, o);
  store.install();
  return store;
}
afterEach(() => store?.restore());

describe("the store's XML, read linearly (AGENTS.md rule 13)", () => {
  it("reads every tag and decodes entities", () => {
    expect(xmlTags("<a><Key>x</Key><Key>y&amp;z</Key><Key>open", "Key")).toEqual(["x", "y&amp;z"]);
    expect(decodeXml("a&amp;b&lt;&#47;&#x2F;&bogus;&")).toBe("a&b<//&bogus;&");
  });
  it("decodes every short string as the scan from each `&` did (#870)", () => {
    // Before: the `;` was searched again from every `&`, quadratic when there is none.
    const names: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
    const before = (text: string): string => {
      const amp = text.indexOf("&");
      if (amp === -1) return text;
      const semi = text.indexOf(";", amp + 1);
      if (semi === -1 || semi - amp > 10)
        return `${text.slice(0, amp)}&${before(text.slice(amp + 1))}`;
      const name = text.slice(amp + 1, semi);
      const code = name.startsWith("#") ? Number.parseInt(name.slice(1), 10) : Number.NaN;
      const decoded =
        names[name] ??
        (Number.isInteger(code) ? String.fromCodePoint(code) : text.slice(amp, semi + 1));
      return text.slice(0, amp) + decoded + before(text.slice(semi + 1));
    };
    let all = [""];
    for (let len = 1; len <= 6; len++) {
      all = all.flatMap((s) => ["&", ";", "amp", "#47", "long-name-"].map((c) => s + c));
      for (const s of all) expect(decodeXml(s), JSON.stringify(s)).toBe(before(s));
    }
  });
  it("stays linear on 100k-character adversarial answers", () => {
    const started = performance.now();
    xmlTags("<Key>".repeat(100_000), "Key");
    xmlTags(`${"<Key>x</Key".repeat(10_000)}>`, "Key");
    decodeXml("&".repeat(100_000));
    decodeXml("&amp".repeat(25_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("cluster records", () => {
  it("finds each object's record across pages and skips its logs", async () => {
    const s = open();
    seed(s, { a1: ["own"], a2: ["leader"], a3: ["own", "leader"], a4: ["leader"] });
    s.objects.set(`${ROOT}do/nsHash_-A/a5/log/1/own.json`, "not a record");
    s.objects.set("other/cluster/v1/do/n/x/own.json", record(1));
    expect(clusterRoot("inst/")).toBe(ROOT);
    seed(s, { a6: ["own"] });
    s.objects.set(`${ROOT}do/nsHash_-A/a6/leader.json`, record(3)); // a move cut short
    expect(await scanObjectRecords(TARGET, ROOT)).toEqual({
      old: ["do/nsHash_-A/a1"],
      copied: ["do/nsHash_-A/a6"],
      both: ["do/nsHash_-A/a3"],
      current: 2,
    });
  });
});

describe("the startup guard", () => {
  const settings = readSettings(ENV);
  const guard = (env: Record<string, string> = ENV, log: string[] = []) =>
    guardBucket(settings, env, (l) => log.push(l), { sleep: async () => {}, attempts: 2 });

  it("passes a new bucket, a missing one and a migrated one silently", async () => {
    const log: string[] = [];
    open();
    await guard(ENV, log);
    store?.restore();
    open({ noBucket: true });
    await guard(ENV, log);
    store?.restore();
    seed(open(), { a: ["leader"], b: ["leader"] });
    await guard(ENV, log);
    expect(log).toEqual([]);
  });

  it("refuses own.json without leader.json, naming the migration", async () => {
    seed(open(), { a: ["own"], b: ["own"], c: ["leader"] });
    await expect(guard()).rejects.toThrow(oldRecordsMessage(BUCKET, 2));
    expect(oldRecordsMessage(BUCKET, 2)).toMatch(/before 1\.20261202\.1.*migrate-bucket/);
  });

  it("sends a move cut short (both records, same bytes) back to migrate-bucket", async () => {
    const s = open();
    seed(s, { a: ["own"] });
    s.objects.set(`${ROOT}do/nsHash_-A/a/leader.json`, record(3));
    await expect(guard()).rejects.toThrow(oldRecordsMessage(BUCKET, 1));
  });

  it("refuses both records on one object, pointing to the backup", async () => {
    seed(open(), { a: ["own", "leader"], b: ["own"] });
    await expect(guard()).rejects.toThrow(bothRecordsMessage(BUCKET, 1, 1));
    expect(bothRecordsMessage(BUCKET, 1, 1)).toMatch(/restore the store from the backup/);
  });

  it("ignores another installation's prefix", async () => {
    const s = open();
    s.objects.set("other/cluster/v1/do/n/x/own.json", record(1));
    await guard();
  });

  it("refuses without static keys, and CLOUDHAL_BUCKET_GUARD=off skips it loudly", async () => {
    const s = open();
    seed(s, { a: ["own"] });
    const noKeys = { ...ENV, AWS_ACCESS_KEY_ID: "" };
    await expect(guard(noKeys)).rejects.toThrow(NO_STATIC_KEYS);
    const log: string[] = [];
    await guard({ ...noKeys, CLOUDHAL_BUCKET_GUARD: "off" }, log);
    await guard({ ...ENV, CLOUDHAL_BUCKET_GUARD: "off" }, log);
    expect(log).toEqual([GUARD_SKIPPED, GUARD_SKIPPED]);
    expect(s.calls).toEqual([]);
  });

  it("waits for a store that does not answer, then says so", async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    try {
      await expect(guard()).rejects.toThrow(/store at http:\/\/store:8333 does not answer/);
    } finally {
      globalThis.fetch = real;
    }
  });
});

describe("migrate-bucket", () => {
  const run = (dryRun = false) => migrateBucket(TARGET, ROOT, { dryRun, now: () => NOW });

  it("refuses while a lease may be live, and goes ahead once every lease ran out", async () => {
    const s = open();
    seed(s, { a: ["own"] });
    lease(s, "n1", NOW + 15_000);
    await expect(run()).rejects.toThrow(/stop every instance first[\s\S]*n1 \(n1:7000\)/);
    lease(s, "n1", NOW - 5_000); // within the clock margin
    await expect(run()).rejects.toThrow(/n1/);
    lease(s, "n1", "{not json");
    await expect(run()).rejects.toThrow(/lease cannot be read/);
    lease(s, "n1", 0); // deregistered on a clean stop
    lease(s, "n2", NOW - 60_000);
    expect((await run()).moved).toBe(1);
  });

  it("moves own.json to leader.json byte for byte, leaves conflicts, and is idempotent", async () => {
    const s = open();
    seed(s, { a: ["own"], b: ["own"], c: ["own", "leader"], d: ["leader"] });
    const before = s.objects.get(`${ROOT}do/nsHash_-A/a/own.json`);
    const dry = await run(true);
    expect(dry).toEqual({ moved: 2, current: 1, conflicts: ["do/nsHash_-A/c"], unreadable: [] });
    expect(s.calls.filter((c) => c.method !== "GET")).toEqual([]);

    const done = await run();
    expect(done).toEqual(dry);
    expect(s.objects.get(`${ROOT}do/nsHash_-A/a/leader.json`)).toBe(before);
    expect(s.objects.has(`${ROOT}do/nsHash_-A/a/own.json`)).toBe(false);
    expect(s.objects.has(`${ROOT}do/nsHash_-A/c/own.json`)).toBe(true);
    expect(s.objects.get(`${ROOT}do/nsHash_-A/c/leader.json`)).toBe(record(4));
    expect(s.objects.has(`${ROOT}do/nsHash_-A/a/log/1/00000001`)).toBe(true);

    const again = await run();
    expect(again).toEqual({ moved: 0, current: 3, conflicts: ["do/nsHash_-A/c"], unreadable: [] });
  });

  it("writes nothing and checks no lease when nothing is left to move", async () => {
    const s = open();
    seed(s, { a: ["leader"] });
    lease(s, "n1", NOW + 15_000);
    expect(await run()).toEqual({ moved: 0, current: 1, conflicts: [], unreadable: [] });
  });

  it("finishes a move cut short, and one a run beside it made", async () => {
    const s = open();
    seed(s, { a: ["own"], b: ["own"] });
    s.objects.set(`${ROOT}do/nsHash_-A/a/leader.json`, record(3));
    s.beforePut = (key) => {
      if (key.includes("/b/")) s.objects.set(key, record(3));
    };
    expect(await run()).toEqual({ moved: 2, current: 0, conflicts: [], unreadable: [] });
    expect([...s.objects.keys()].filter((k) => k.endsWith("own.json"))).toEqual([]);
  });

  it("keeps own.json when leader.json appears before the write", async () => {
    const s = open();
    seed(s, { a: ["own"] });
    s.beforePut = (key) => s.objects.set(key, record(9));
    const r = await run();
    expect(r.conflicts).toEqual(["do/nsHash_-A/a"]);
    expect(s.objects.has(`${ROOT}do/nsHash_-A/a/own.json`)).toBe(true);
    expect(s.objects.get(`${ROOT}do/nsHash_-A/a/leader.json`)).toBe(record(9));
  });

  it("stops on a store that refuses If-None-Match, and checks the copy on one that ignores it", async () => {
    seed(open({ conditional: "refuse" }), { a: ["own"] });
    await expect(run()).rejects.toThrow(/refused a conditional write/);
    expect(store?.objects.has(`${ROOT}do/nsHash_-A/a/own.json`)).toBe(true);
    store?.restore();

    const s = open({ conditional: "ignore" });
    seed(s, { a: ["own"], b: ["own"] });
    s.beforePut = (key) => {
      if (key.includes("/b/")) queueMicrotask(() => s.objects.set(key, record(9)));
    };
    const r = await run();
    expect(r.moved).toBe(1);
    expect(r.conflicts).toEqual(["do/nsHash_-A/b"]);
    expect(s.objects.has(`${ROOT}do/nsHash_-A/b/own.json`)).toBe(true);
  });

  it("keeps an own.json that is not a record", async () => {
    const s = open();
    s.objects.set(`${ROOT}do/n/x/own.json`, "garbage");
    expect((await run()).unreadable).toEqual(["do/n/x"]);
    expect(s.objects.has(`${ROOT}do/n/x/own.json`)).toBe(true);
  });

  it("runs as a command from the store's settings alone, exit 1 when something is left", async () => {
    const s = open();
    seed(s, { a: ["own"], c: ["own", "leader"] });
    const log: string[] = [];
    const env = {
      CLOUDHAL_S3_ENDPOINT: ENDPOINT,
      CLOUDHAL_S3_BUCKET: BUCKET,
      CLOUDHAL_S3_PREFIX: "/inst",
      AWS_ACCESS_KEY_ID: "k",
      AWS_SECRET_ACCESS_KEY: "s",
    };
    const go = (dryRun: boolean) =>
      runMigrateBucket({ env, dryRun, log: (l) => log.push(l), now: () => NOW });
    expect(await go(true)).toBe(1);
    expect(log.join("\n")).toMatch(/dry run[\s\S]*would move 1 own\.json → leader\.json/);
    s.objects.delete(`${ROOT}do/nsHash_-A/c/own.json`);
    expect(await go(false)).toBe(0);
    expect(log.at(-1)).toBe(
      "migrate-bucket: moved 1 own.json → leader.json; 1 already on leader.json",
    );
    expect(await go(false)).toBe(0);
    expect(log.at(-1)).toMatch(/moved 0 .* 2 already on leader\.json/);
    await expect(
      runMigrateBucket({ env: { ...env, AWS_SECRET_ACCESS_KEY: "" }, dryRun: false }),
    ).rejects.toThrow(/static store credentials/);
  });

  it("runs in start with CLOUDHAL_MIGRATE_BUCKET=1, and refuses to start on a conflict", async () => {
    const s = open();
    seed(s, { a: ["own"] });
    const settings = readSettings(ENV);
    const log: string[] = [];
    await migrateAtStart(settings, ENV, (l) => log.push(l));
    expect(s.calls).toEqual([]);
    await migrateAtStart(settings, { ...ENV, CLOUDHAL_MIGRATE_BUCKET: "1" }, (l) => log.push(l));
    expect(log[0]).toBe(
      "selfhost: migrate-bucket: moved 1 own.json → leader.json; 0 already on leader.json",
    );
    seed(s, { c: ["own", "leader"] });
    await expect(
      migrateAtStart(settings, { ...ENV, CLOUDHAL_MIGRATE_BUCKET: "1" }, () => {}),
    ).rejects.toThrow(/1 object has both own\.json and leader\.json/);
  });
});
