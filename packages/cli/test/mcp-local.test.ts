/**
 * RFC-0058 B5 (#588): `cloudhal mcp`'s local mode and `--remote`. `cloudhal studio` writes an
 * owner-only `mcp-local.json` with a loopback `/mcp` URL and a per-start token and removes it on
 * stop; `cloudhal mcp` finds it, refuses unsafe, stale or unreachable files, and relays a client's
 * calls and listen streams through Studio's rooms; `--remote` takes its key from a file or the
 * environment, never an argument, and only over https (http on this machine).
 */
import { spawn } from "node:child_process";
import { chmod, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { LiveSettingsStore } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { runProxy } from "@cloudhal/mcp-server/proxy";
import { Client, type Transport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  LOCAL_FILE,
  localMcpUrl,
  readLocalFile,
  removeLocalFile,
  writeLocalFile,
} from "../src/commands/mcp-local-file.ts";
import {
  KEY_ENV,
  localTarget,
  type ProxyTarget,
  readAgentKey,
  remoteUrl,
} from "../src/commands/mcp-proxy.ts";
import { readProjectConfig } from "../src/config.ts";
import { init, studio } from "../src/index.ts";

/** An SDK client transport over the proxy, as a stdio host would drive `cloudhal mcp`. */
function proxyTransport(target: ProxyTarget): Transport {
  const queue: string[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  const input: AsyncIterable<string> = {
    async *[Symbol.asyncIterator]() {
      while (true) {
        if (queue.length > 0) yield queue.shift() as string;
        else if (ended) return;
        else await new Promise<void>((r) => (wake = r));
      }
    },
  };
  let done: Promise<void> = Promise.resolve();
  const transport: Transport = {
    async start() {
      done = runProxy({
        url: target.url,
        headers: target.headers,
        input,
        write: (line) => transport.onmessage?.(JSON.parse(line)),
      });
    },
    async send(message) {
      queue.push(`${JSON.stringify(message)}\n`);
      wake?.();
    },
    async close() {
      ended = true;
      wake?.();
      await done;
      transport.onclose?.();
    },
  };
  return transport;
}

/** The pid of a process that has exited. */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
  const pid = child.pid as number;
  await new Promise((r) => child.once("exit", r));
  return pid;
}

describe("the local discovery file", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-mcp-local-"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const file = (over: Record<string, unknown> = {}) => ({
    v: 1 as const,
    url: "http://127.0.0.1:8787/mcp",
    token: "t".repeat(43),
    pid: process.pid,
    startedAt: new Date().toISOString(),
    ...over,
  });

  it("is written owner-only and read back; missing, unsafe, invalid and stale files are refused", async () => {
    expect(await readLocalFile(dir)).toBe("missing");
    await writeLocalFile(dir, file());
    const target = path.join(dir, LOCAL_FILE);
    if (process.platform !== "win32") expect((await stat(target)).mode & 0o777).toBe(0o600);
    expect(await readLocalFile(dir)).toMatchObject({ url: "http://127.0.0.1:8787/mcp" });

    if (process.platform !== "win32") {
      await chmod(target, 0o644);
      expect(await readLocalFile(dir)).toBe("unsafe");
      await chmod(target, 0o600);
      const other = path.join(dir, "elsewhere.json");
      await writeFile(other, JSON.stringify(file()), { mode: 0o600 });
      await rm(target);
      await symlink(other, target);
      expect(await readLocalFile(dir)).toBe("unsafe");
      await rm(target);
    }
    for (const bad of [
      file({ url: "http://192.168.1.2:8787/mcp" }),
      file({ url: "https://127.0.0.1:8787/mcp" }),
      file({ token: "short" }),
      file({ v: 2 }),
    ]) {
      await writeLocalFile(dir, bad as ReturnType<typeof file>);
      expect(await readLocalFile(dir)).toBe("invalid");
    }
    await writeLocalFile(dir, file({ pid: await deadPid() }));
    expect(await readLocalFile(dir)).toBe("stale");
  });

  it("is removed only while it holds the remover's token", async () => {
    await writeLocalFile(dir, file({ token: "a".repeat(43) }));
    await removeLocalFile(dir, "b".repeat(43));
    expect(await readLocalFile(dir)).toMatchObject({ token: "a".repeat(43) });
    await removeLocalFile(dir, "a".repeat(43));
    expect(await readLocalFile(dir)).toBe("missing");
  });

  it("names a loopback /mcp URL", () => {
    expect(localMcpUrl(undefined, 8787)).toBe("http://127.0.0.1:8787/mcp");
    expect(localMcpUrl("::1", 9)).toBe("http://[::1]:9/mcp");
  });
});

describe("cloudhal mcp --remote", () => {
  it("accepts https origins (http only on this machine) and points at /mcp", () => {
    expect(remoteUrl("https://admin.example.com")).toBe("https://admin.example.com/mcp");
    expect(remoteUrl("https://admin.example.com/mcp")).toBe("https://admin.example.com/mcp");
    expect(remoteUrl("http://localhost:8787/")).toBe("http://localhost:8787/mcp");
    expect(() => remoteUrl("http://admin.example.com")).toThrow(/https/);
    expect(() => remoteUrl("https://user:pw@admin.example.com")).toThrow(/credentials/);
    expect(() => remoteUrl("admin.example.com")).toThrow(/origin/);
  });

  it("reads the key from a file or the environment and never echoes it", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "cloudhal-mcp-key-"));
    try {
      const keyFile = path.join(dir, "key");
      await writeFile(keyFile, "file-key-value\n", { mode: 0o600 });
      const warnings: string[] = [];
      expect(await readAgentKey(keyFile, {}, (l) => warnings.push(l))).toBe("file-key-value");
      expect(await readAgentKey(undefined, { [KEY_ENV]: " env-key " }, () => {})).toBe("env-key");
      if (process.platform !== "win32") {
        await chmod(keyFile, 0o644);
        await readAgentKey(keyFile, {}, (l) => warnings.push(l));
        expect(warnings.join("\n")).toMatch(/chmod 600/);
        expect(warnings.join("\n")).not.toContain("file-key-value");
      }
      const missing = await readAgentKey(undefined, {}, () => {}).catch((e: Error) => e.message);
      expect(missing).toMatch(new RegExp(KEY_ENV));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("cloudhal mcp through a running cloudhal studio", () => {
  let tmp: string;
  let projectDir: string;
  let dataDir: string;
  let siteId: string;
  let pageId: string;

  beforeAll(async () => {
    tmp = await mkdtemp(path.join(os.tmpdir(), "cloudhal-mcp-studio-"));
    projectDir = path.join(tmp, "site");
    await init({ dir: projectDir, name: "Local" });
    const cfg = await readProjectConfig(projectDir);
    dataDir = path.join(projectDir, cfg.dataDir);
    // Live presence on, so an agent may listen.
    const local = await openLocalStore(dataDir);
    siteId = cfg.siteId;
    pageId = ((await local.store.listPages(siteId))[0] as { id: string }).id;
    await new LiveSettingsStore(local.sql).save(siteId, "presence", 0, "user_owner00001");
    await local.close();
  }, 120_000);

  afterAll(async () => {
    await rm(tmp, { recursive: true, force: true });
  });

  it("finds Studio, relays calls and a listen through its rooms, and forgets it on stop", async () => {
    expect(await localTarget({ dataDir })).toBe("missing");
    const s = await studio({
      projectDir,
      noAuth: true,
      port: 0,
      scheduler: false,
      studioDist: path.join(tmp, "no-studio"),
    });
    let stopped = false;
    try {
      if (process.platform !== "win32")
        expect((await stat(path.join(dataDir, LOCAL_FILE))).mode & 0o777).toBe(0o600);
      const target = await localTarget({ dataDir, mode: "edits" });
      if (typeof target === "string") throw new Error(`no local target: ${target}`);
      expect(target.url).toBe(`http://127.0.0.1:${s.port}/mcp`);

      // A wrong token is refused, not served as someone else.
      const wrong = await fetch(target.url, {
        method: "POST",
        headers: { "content-type": "application/json", "cloudhal-local-token": "x".repeat(43) },
        body: '{"jsonrpc":"2.0","id":1,"method":"ping"}',
      });
      expect(wrong.status).toBe(401);

      const client = new Client(
        { name: "Claude", version: "1.0.0" },
        { versionNegotiation: { mode: { pin: "2026-07-28" } } },
      );
      await client.connect(proxyTransport(target));
      const site = await client.callTool({ name: "get_site", arguments: { siteId } });
      expect(site.isError).not.toBe(true);
      const kinds: string[] = [];
      client.setNotificationHandler("notifications/resources/updated", (n) => {
        const meta = n.params._meta as Record<string, { frames: { kind: string }[] }> | undefined;
        for (const f of meta?.["dev.cloudhal/live"]?.frames ?? []) kinds.push(f.kind);
      });
      const sub = await client.listen({
        resourceSubscriptions: [`cloudhal://sites/${siteId}/activity/page/${pageId}`],
      });
      for (let i = 0; i < 200 && !kinds.includes("welcome"); i++)
        await new Promise((r) => setTimeout(r, 10));
      expect(kinds).toContain("welcome");
      await sub.close();
      await client.close();

      await s.stop();
      stopped = true;
      expect(await readLocalFile(dataDir)).toBe("missing");
      expect(await localTarget({ dataDir })).toBe("missing");
    } finally {
      if (!stopped) await s.stop();
    }
  }, 120_000);
});
