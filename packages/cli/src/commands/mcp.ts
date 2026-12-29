/**
 * `cloudhal mcp` — the project's MCP server over stdio, for local clients (Claude Code, Cursor, …).
 * The caller is the local developer, so the default scopes are unrestricted; the approval gate
 * (publish / rollback / delete) still applies and is answered inside the client.
 *
 * RFC-0058 B5 (#588): with a `cloudhal studio` running for the project (its `mcp-local.json` in
 * the data directory), the command proxies to Studio's `/mcp` instead (`mcp-proxy.ts`), so node
 * writes and listens go through Studio's rooms; with none it serves in process as before.
 * `--remote <origin>` proxies to a deployment's `/mcp` with an agent key (`CLOUDHAL_MCP_KEY` or
 * `--key-file`).
 */

import { access } from "node:fs/promises";
import path from "node:path";
import {
  type AgentMode,
  AuditLog,
  DEFAULT_AGENT_MODE,
  type LoadedSkill,
  loadSkills,
  type Scope,
} from "@cloudhal/agent-runtime";
import { markWholeSites } from "@cloudhal/core-ts";
import { openLocalStore } from "@cloudhal/core-ts/local";
import { nodeTransport } from "@cloudhal/core-ts/media-node";
import { SqlFormStore } from "@cloudhal/forms/sql";
import { serveCloudhalStdio } from "@cloudhal/mcp-server/stdio";
import { SqlScheduleStore } from "@cloudhal/schedules/sql";
import { assetDir } from "../assets.ts";
import { loadBlockRegistry, loadThemeDesign, loadThemeSettings } from "../blocks.ts";
import { readProjectConfig } from "../config.ts";
import { localRender } from "../render-chrome.ts";
import { localAnalytics } from "./analytics.ts";
import { localComments } from "./comments-local.ts";
import { localTarget, type ProxyTarget, proxyStdio, remoteTarget } from "./mcp-proxy.ts";
import { automationsEnabled, startLocalScheduler } from "./scheduler-local.ts";

export interface McpOptions {
  readonly projectDir: string;
  /** Scopes granted to the client. Default: everything (`*`). */
  readonly scopes?: readonly Scope[];
  /** Directory of skills to expose as resources. Default: `<project>/skills`, else the bundled official skills. */
  readonly skillsDir?: string;
  /** Base URL of a running `cloudhal dev`, for preview links. */
  readonly previewUrl?: string;
  /** Agent mode (ADR-0015). Default `edits`; `bypass` is allowed here because this is local. */
  readonly mode?: AgentMode;
  /** B5: a deployment's origin; the command then proxies to its `/mcp` with an agent key. */
  readonly remote?: string;
  /** B5: the file holding the agent key for `remote` (else `CLOUDHAL_MCP_KEY`). */
  readonly keyFile?: string;
  /** B5: `false` never uses a running Studio (tests); default: use it when there is one. */
  readonly local?: boolean;
  /** The environment the key is read from (tests); default `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** Where the official skills live when running from the monorepo or an installed package. */
export async function resolveSkillsDir(projectDir: string): Promise<string | undefined> {
  const own = path.join(projectDir, "skills");
  if (await exists(own)) return own;
  return assetDir("skills");
}

const note = (line: string) => process.stderr.write(`cloudhal mcp: ${line}\n`);

/** Runs the proxy until stdin ends; `stop` waits for it. */
function proxied(target: ProxyTarget): { stop(): Promise<void> } {
  note(`relaying to ${target.label}`);
  const { done } = proxyStdio(target);
  return { stop: () => done };
}

export async function mcp(options: McpOptions): Promise<{ stop(): Promise<void> }> {
  if (options.remote !== undefined)
    return proxied(
      await remoteTarget({
        origin: options.remote,
        keyFile: options.keyFile,
        env: options.env ?? process.env,
        warn: note,
      }),
    );
  const cfg = await readProjectConfig(options.projectDir);
  if (options.local !== false) {
    const target = await localTarget({
      dataDir: path.join(options.projectDir, cfg.dataDir),
      scopes: options.scopes,
      mode: options.mode,
    });
    if (typeof target !== "string") return proxied(target);
    if (target !== "missing")
      note(`not using the local Studio file (${target}); serving in process`);
  }
  // The theme's block types (RFC-0015 §6) join the built-ins, and its design settings
  // (RFC-0017 §1) check `Site.theme.config`: validated, offered, listed.
  const local = await openLocalStore(path.join(options.projectDir, cfg.dataDir), {
    blocks: await loadBlockRegistry(options.projectDir),
    themeSettings: await loadThemeSettings(options.projectDir),
    themeDesign: await loadThemeDesign(options.projectDir),
  });
  // RFC-0059 A7: a `cloudhal` of another version may have written to this file since.
  await markWholeSites(local.sql, { at: new Date().toISOString() });
  const skillsDir = options.skillsDir ?? (await resolveSkillsDir(options.projectDir));
  const skills: LoadedSkill[] = skillsDir ? await loadSkills(skillsDir) : [];
  // The comment tools read and moderate the project's comments (RFC-0007 §11). The process owns
  // the store while a client runs it, so it also runs the scheduler's Node ticker (RFC-0008 §8.4):
  // releases, automations and the hourly comments job behind its watermark.
  const comments = await localComments(local.sql, local.dataDir);
  const ticker = startLocalScheduler({
    sql: local.sql,
    blobs: local.blobs,
    graph: local.store,
    log: (l) => process.stderr.write(`cloudhal mcp: ${l}\n`),
  });
  const handle = serveCloudhalStdio({
    store: local.store,
    principal: {
      actor: { kind: "agent", id: "agent_localstdio", name: "local MCP client" },
      scopes: [...(options.scopes ?? ["*"])],
      mode: options.mode ?? DEFAULT_AGENT_MODE,
      local: true,
    },
    audit: new AuditLog(local.sql, { channel: "mcp" }), // RFC-0061 §2: `cloudhal mcp` is an MCP server
    skills,
    previewBaseUrl: options.previewUrl,
    // fetch_asset_url resolves, checks and pins every address on Node (RFC-0004 §5.7).
    media: { fetchTransport: nodeTransport() },
    // RFC-0021 §4: render_page with the local Chrome, when there is one.
    render: localRender(),
    // The analytics tools read the project's SQLite (RFC-0006 L3).
    analytics: localAnalytics(local.sql, cfg),
    comments,
    // RFC-0057 §6: a Form publishes only while the site's forms can deliver its posts.
    forms: new SqlFormStore(local.sql),
    // RFC-0008 §12: the schedule tools on the project's SQLite, poking this process's ticker.
    schedules: {
      store: new SqlScheduleStore(local.sql),
      scheduler: ticker,
      maxNewBodies: Number.POSITIVE_INFINITY,
      // §11.6: `CLOUDHAL_AUTOMATIONS=off` refuses automation keys and stops occurrences.
      automationsEnabled: automationsEnabled(),
    },
    onerror: (e) => process.stderr.write(`cloudhal mcp: ${e.message}\n`),
  });
  return {
    stop: async () => {
      ticker.stop();
      await handle.close();
      await local.close();
    },
  };
}
