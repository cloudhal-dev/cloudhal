/**
 * `cloudhal mcp`'s local mode (RFC-0058 B5, #588): how a running `cloudhal studio` tells
 * `cloudhal mcp` where it is. Studio writes `<dataDir>/mcp-local.json` when it starts on a loopback
 * address and removes it when it stops:
 *
 *     {"v":1,"url":"http://127.0.0.1:8787/mcp","token":"<43 base64url chars>","pid":1234,
 *      "startedAt":"2026-12-08T10:00:00.000Z"}
 *
 * - **Permissions.** Written to a temporary file opened `wx` with mode 0600, then renamed into
 *   place, so the token is never readable by another user, even for a moment. On Windows the mode
 *   is not enforced; the file sits in the project's data directory.
 * - **Token.** 32 random bytes per start; never printed or logged. `cloudhal mcp` sends it as
 *   `Cloudhal-Local-Token`, and the server honours it from loopback only (`@cloudhal/api`).
 * - **Stale files.** `cloudhal mcp` uses the file only when it is a regular file (not a link) of
 *   this user, mode 0600, names a loopback `/mcp` URL, its process is alive, and the server
 *   answers a `ping` with the token. Otherwise it runs the in-process server, as before. Studio
 *   removes the file on stop only while it still holds its own token (a newer Studio's file
 *   stays).
 */
import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";

export const LOCAL_FILE = "mcp-local.json";

export interface LocalFile {
  v: 1;
  url: string;
  token: string;
  pid: number;
  startedAt: string;
}

/** A fresh token: 32 random bytes, base64url. */
export const newLocalToken = (): string => randomBytes(32).toString("base64url");

/** The `/mcp` URL of a server listening on `hostname:port` (loopback names only). */
export function localMcpUrl(hostname: string | undefined, port: number): string {
  const h = hostname === undefined || hostname === "localhost" ? "127.0.0.1" : hostname;
  return `http://${h.includes(":") ? `[${h}]` : h}:${port}/mcp`;
}

/** Writes the file owner-only (0600) and atomically. */
export async function writeLocalFile(dataDir: string, file: LocalFile): Promise<void> {
  const target = path.join(dataDir, LOCAL_FILE);
  const temp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(`${JSON.stringify(file)}\n`);
    await handle.chmod(0o600);
  } finally {
    await handle.close();
  }
  await rename(temp, target);
}

/** Removes the file while it still holds `token` (a later Studio's file stays). */
export async function removeLocalFile(dataDir: string, token: string): Promise<void> {
  const target = path.join(dataDir, LOCAL_FILE);
  const kept = await readFile(target, "utf8").catch(() => undefined);
  if (kept === undefined) return;
  try {
    if ((JSON.parse(kept) as Partial<LocalFile>).token !== token) return;
  } catch {
    return;
  }
  await rm(target, { force: true });
}

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);

function isLocalFile(value: unknown): value is LocalFile {
  if (typeof value !== "object" || value === null) return false;
  const f = value as Partial<LocalFile>;
  if (f.v !== 1 || typeof f.token !== "string" || f.token.length < 32 || f.token.length > 256)
    return false;
  if (!Number.isSafeInteger(f.pid) || (f.pid as number) <= 0 || typeof f.url !== "string")
    return false;
  try {
    const url = new URL(f.url);
    return url.protocol === "http:" && LOOPBACK.has(url.hostname) && url.pathname === "/mcp";
  } catch {
    return false;
  }
}

/** True while `pid` runs (signal 0 checks without signalling; another user's process is not ours). */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Why a file was not used (for a line on stderr; never the token). */
export type LocalSkip = "missing" | "unsafe" | "invalid" | "stale" | "unreachable";

/** The file, when it is safe to use and its process is alive; else why not. */
export async function readLocalFile(dataDir: string): Promise<LocalFile | LocalSkip> {
  const target = path.join(dataDir, LOCAL_FILE);
  // Opened without following a link, then checked on the open handle (no swap in between).
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
    (error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? "missing" : "unsafe") as LocalSkip,
  );
  if (typeof handle === "string") return handle;
  let text: string;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return "unsafe";
    if (process.platform !== "win32") {
      if ((stat.mode & 0o077) !== 0) return "unsafe";
      if (typeof process.getuid === "function" && stat.uid !== process.getuid()) return "unsafe";
    }
    if (stat.size > 4096) return "invalid";
    text = await handle.readFile("utf8");
  } finally {
    await handle.close();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return "invalid";
  }
  if (!isLocalFile(parsed)) return "invalid";
  if (!alive(parsed.pid)) return "stale";
  return parsed;
}

/**
 * Studio's side: writes the file for a server on `hostname:port` and returns how to remove it;
 * nothing when it could not be written (local mode is then off, said once in the log).
 */
export async function announceLocal(o: {
  dataDir: string;
  hostname: string | undefined;
  port: number;
  token: string;
  log?: ((line: string) => void) | undefined;
}): Promise<{ remove(): Promise<void> } | undefined> {
  try {
    await writeLocalFile(o.dataDir, {
      v: 1,
      url: localMcpUrl(o.hostname, o.port),
      token: o.token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
    });
  } catch (error) {
    o.log?.(
      `cloudhal mcp's local mode is off: ${LOCAL_FILE} not written (${(error as Error).name})`,
    );
    return undefined;
  }
  return { remove: () => removeLocalFile(o.dataDir, o.token).catch(() => undefined) };
}
