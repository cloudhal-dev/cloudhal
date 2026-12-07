/**
 * `cloudhal mcp`'s two proxy modes (RFC-0058 B5, #588), both `@cloudhal/mcp-server/proxy` between
 * the client's stdio and an `/mcp` endpoint:
 *
 * - **Local**: a `cloudhal studio` runs for this project (`mcp-local-file.ts`). Its token goes in
 *   `Cloudhal-Local-Token`, with this command's `--mode` and `--scopes`; writes and listens go
 *   through Studio's rooms, and gated calls wait for a person in Studio's Approvals.
 * - **Remote** (`--remote <origin>`): a deployment's `/mcp` with an agent key, read from
 *   `--key-file <path>` or the `CLOUDHAL_MCP_KEY` environment variable, never from an argument.
 *   The origin must be https (http only on this machine). The key goes only to that origin, as
 *   `Authorization: Bearer`, and is never printed.
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { AgentMode, Scope } from "@cloudhal/agent-runtime";
import { LOCAL_MODE_HEADER, LOCAL_SCOPES_HEADER, LOCAL_TOKEN_HEADER } from "@cloudhal/api";
import { runProxy } from "@cloudhal/mcp-server/proxy";
import { type LocalFile, type LocalSkip, readLocalFile } from "./mcp-local-file.ts";

export const KEY_ENV = "CLOUDHAL_MCP_KEY";

export interface ProxyTarget {
  url: string;
  headers: Record<string, string>;
  /** For the one line on stderr (never the credential). */
  label: string;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const PROBE_MS = 2_000;

/** The `/mcp` URL of `--remote <origin>`: https, or http on this machine. */
export function remoteUrl(origin: string): string {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new Error(
      `--remote needs an origin such as https://admin.example.com, not "${origin.slice(0, 80)}"`,
    );
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOOPBACK.has(url.hostname)))
    throw new Error(
      "--remote must be https (http only for localhost): the agent key would travel in clear",
    );
  if (url.username || url.password) throw new Error("--remote must not carry credentials");
  const dir = url.pathname.endsWith("/") ? url.pathname.slice(0, -1) : url.pathname;
  const base = dir.endsWith("/mcp") ? dir : `${dir}/mcp`;
  return `${url.origin}${base}`;
}

/** The agent key: `--key-file` first, else `CLOUDHAL_MCP_KEY`. */
export async function readAgentKey(
  keyFile: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  warn: (line: string) => void,
): Promise<string> {
  if (keyFile) {
    const file = path.resolve(keyFile);
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) throw new Error(`--key-file ${keyFile}: no such file`);
    if (process.platform !== "win32" && (info.mode & 0o077) !== 0)
      warn(`cloudhal mcp: ${keyFile} is readable by other users; chmod 600 it`);
    const key = (await readFile(file, "utf8")).trim();
    if (!key) throw new Error(`--key-file ${keyFile} is empty`);
    return key;
  }
  const key = env[KEY_ENV]?.trim();
  if (!key)
    throw new Error(
      `--remote needs an agent key: set ${KEY_ENV} or pass --key-file <path> (never the key itself)`,
    );
  return key;
}

export async function remoteTarget(input: {
  origin: string;
  keyFile?: string | undefined;
  env: Readonly<Record<string, string | undefined>>;
  warn: (line: string) => void;
}): Promise<ProxyTarget> {
  const url = remoteUrl(input.origin);
  const key = await readAgentKey(input.keyFile, input.env, input.warn);
  return { url, headers: { authorization: `Bearer ${key}` }, label: new URL(url).origin };
}

/** Answers when the server takes the token (anything but 401/403/404 within 2 s). */
async function answers(file: LocalFile, fetcher: typeof fetch): Promise<boolean> {
  try {
    const res = await fetcher(file.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        [LOCAL_TOKEN_HEADER]: file.token,
      },
      body: '{"jsonrpc":"2.0","id":"cloudhal-probe","method":"ping"}',
      signal: AbortSignal.timeout(PROBE_MS),
    });
    await res.body?.cancel().catch(() => undefined);
    return ![401, 403, 404].includes(res.status) && res.status < 500;
  } catch {
    return false;
  }
}

/** The running Studio of this data directory, or why there is none. */
export async function localTarget(input: {
  dataDir: string;
  scopes?: readonly Scope[] | undefined;
  mode?: AgentMode | undefined;
  fetch?: typeof fetch | undefined;
}): Promise<ProxyTarget | LocalSkip> {
  const file = await readLocalFile(input.dataDir);
  if (typeof file === "string") return file;
  if (!(await answers(file, input.fetch ?? fetch))) return "unreachable";
  return {
    url: file.url,
    headers: {
      [LOCAL_TOKEN_HEADER]: file.token,
      ...(input.mode ? { [LOCAL_MODE_HEADER]: input.mode } : {}),
      ...(input.scopes ? { [LOCAL_SCOPES_HEADER]: input.scopes.join(",") } : {}),
    },
    label: `cloudhal studio at ${new URL(file.url).origin}`,
  };
}

/** Runs the proxy over this process's stdio until stdin ends. */
export function proxyStdio(target: ProxyTarget): { done: Promise<void> } {
  const warn = (line: string) => process.stderr.write(`${line}\n`);
  const done = runProxy({
    url: target.url,
    headers: target.headers,
    input: process.stdin,
    write: (line) => process.stdout.write(`${line}\n`),
    warn,
  });
  return { done };
}
