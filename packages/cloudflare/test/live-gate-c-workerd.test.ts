/**
 * RFC-0058 phase C's gate on real workerd (#614, wrangler's test harness): two people's tabs on a
 * page's `WorkspaceRoom` (WebSockets through `/room/connect`) send `patch` and `fieldSet` frames
 * while an agent calls `patch_draft` through `/mcp` (the MCP server over `durableLiveRooms`, as the
 * admin Worker mounts it), for a few seconds. The scenario and its checks are
 * `packages/core-ts/bench/live/phase-c`: no refusal of the 409 kind, every accepted op landed once
 * (applied or filed as a page proposal), every copy equal to the page the room's checkpoint
 * stored, and `field_moved` only where two writers hit one field within 5 s.
 *
 * Seeds: `LIVE_GATE_C_SEEDS` (how many; default 1) from `LIVE_GATE_C_FROM` (default 1), each
 * `LIVE_GATE_C_SECONDS` long (default 4). `.github/workflows/live-spike.yml` runs more of them.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { LiveActor, Page } from "@cloudhal/core-contracts";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { phaseCGate } from "../../core-ts/bench/live/phase-c/scenario.ts";
import {
  type CallResult,
  type GateFrame,
  type GateTarget,
  type StoredState,
  toolErrorCode,
} from "../../core-ts/bench/live/phase-c/target.ts";
import { encodeActor } from "../src/live-protocol.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/live-gate");
const ORIGIN = "https://admin.example.test";
const AGENT_ID = "agent_gatec00001";

const SEEDS = Number(process.env.LIVE_GATE_C_SEEDS ?? 1);
const FROM = Number(process.env.LIVE_GATE_C_FROM ?? 1);
const SECONDS = Number(process.env.LIVE_GATE_C_SECONDS ?? 4);

describe("phase C gate on workerd (RFC-0058 #614)", () => {
  let harness: ReturnType<typeof createTestHarness>;

  beforeAll(async () => {
    // A generated session secret (never a fixed one in a fixture).
    const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    harness = createTestHarness({
      root,
      workers: [
        { configPath: path.join(root, "wrangler.jsonc"), secrets: { BETTER_AUTH_SECRET: secret } },
      ],
    });
    await harness.listen();
  }, 300_000);

  afterAll(async () => {
    await harness?.close();
  });

  const fetchIn = (url: string | URL, init?: RequestInit) =>
    harness.fetch(String(url), init as never) as unknown as Promise<Response>;

  async function target(): Promise<GateTarget & { close(): Promise<void> }> {
    const seeded = await fetchIn(`${ORIGIN}/gate/seed`, { method: "POST" });
    expect(seeded.status).toBe(200);
    const page = (await seeded.json()) as Page;
    const client = new Client({ name: "Claude", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), { fetch: fetchIn }),
    );
    const q = `site=${page.siteId}&page=${page.id}`;
    return {
      page,
      agentId: AGENT_ID,
      async join(actor: LiveActor, onFrame: (f: GateFrame) => void) {
        const res = await fetchIn(
          `${ORIGIN}/room/connect?${q}&actor=${encodeActor(actor)}&coord=1`,
          { headers: { upgrade: "websocket" } },
        );
        expect(res.status).toBe(101);
        const ws = (res as unknown as { webSocket: WebSocket }).webSocket;
        (ws as unknown as { accept(): void }).accept();
        ws.addEventListener("message", (event) => {
          if (event.data !== "pong") onFrame(JSON.parse(String(event.data)) as GateFrame);
        });
        const send = (frame: Record<string, unknown>) => {
          try {
            ws.send(JSON.stringify({ schemaVersion: 1, ...frame }));
          } catch {
            // closed meanwhile; the gate counts the missing answer
          }
        };
        send({ kind: "hello" });
        return { send, close: () => ws.close(1000) };
      },
      async call(tool, args): Promise<CallResult> {
        const res = await client.callTool({ name: tool, arguments: args });
        const text = (res.content as { text?: string }[])[0]?.text ?? "";
        const data = (res.structuredContent ?? {}) as Record<string, unknown>;
        return res.isError
          ? { error: true, text, data, code: toolErrorCode(text) }
          : { error: false, text, data };
      },
      async stored() {
        return (await (
          await fetchIn(`${ORIGIN}/gate/state?page=${page.id}`)
        ).json()) as StoredState;
      },
      close: () => client.close(),
    };
  }

  for (let seed = FROM; seed < FROM + SEEDS; seed++)
    it(`two people and an agent on one page, seed ${seed}: no 409, once each, converged`, async () => {
      const t = await target();
      try {
        const report = await phaseCGate(t, { seed, seconds: SECONDS });
        console.log(JSON.stringify(report));
        expect(report.failures).toEqual([]);
        expect(report.conflicts).toBe(0);
        expect(report.converged).toBe("2/2");
        expect(report.patches.applied).toBeGreaterThan(5);
        expect(report.sets.applied).toBeGreaterThan(2);
        expect(report.agent.applied + report.agent.proposed).toBeGreaterThan(3);
      } finally {
        await t.close();
      }
    }, 90_000);
});
