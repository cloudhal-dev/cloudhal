/**
 * RFC-0058 phase D's gate on real workerd (#680, wrangler's test harness): an observer and three
 * people's tabs on an article's `WorkspaceRoom` at `bodies` (WebSockets through `/room/connect`)
 * type through the editor's `CommitClient` while an agent reads the live body and calls
 * `edit_body` through `/mcp` (the MCP server over `durableLiveRooms`, as the admin Worker mounts
 * it). The scenario and §11a's gates 1–7 are `packages/core-ts/bench/live/phase-d`; the room's
 * clocks are real here, so the gate's waits sleep and never judge how long anything took.
 *
 * Seeds: `LIVE_GATE_D_SEEDS` (how many; default 1) from `LIVE_GATE_D_FROM` (default 1).
 * `.github/workflows/live-spike.yml` runs more of them.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestHarness } from "wrangler";
import { phaseDGate } from "../../core-ts/bench/live/phase-d/scenario.ts";
import {
  type BodyGateTarget,
  type CallResult,
  type GateFrame,
  type StoredBody,
  toolErrorCode,
} from "../../core-ts/bench/live/phase-d/target.ts";
import { encodeActor } from "../src/live-protocol.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "fixtures/live-gate");
const ORIGIN = "https://admin.example.test";
/** The fixture's MCP principal (`fixtures/live-gate/worker.ts`). */
const AGENT_ID = "agent_gatec00001";

const SEEDS = Number(process.env.LIVE_GATE_D_SEEDS ?? 1);
const FROM = Number(process.env.LIVE_GATE_D_FROM ?? 1);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("phase D gate on workerd (RFC-0058 #680)", () => {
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

  async function target(): Promise<BodyGateTarget & { close(): Promise<void> }> {
    const client = new Client({ name: "Claude", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${ORIGIN}/mcp`), { fetch: fetchIn }),
    );
    let entry: ContentEntry | undefined;
    return {
      agentId: AGENT_ID,
      async seed(markdown) {
        const res = await fetchIn(`${ORIGIN}/gate/seed-body`, {
          method: "POST",
          body: JSON.stringify({ markdown }),
        });
        expect(res.status).toBe(200);
        entry = (await res.json()) as ContentEntry;
        return entry;
      },
      async join(actor: LiveActor, onFrame: (f: GateFrame) => void) {
        const q = `site=${entry?.siteId}&entry=${entry?.id}&actor=${encodeActor(actor)}`;
        const res = await fetchIn(`${ORIGIN}/room/connect?${q}&coord=1&bodies=1`, {
          headers: { upgrade: "websocket" },
        });
        expect(res.status).toBe(101);
        const ws = (res as unknown as { webSocket: WebSocket }).webSocket;
        (ws as unknown as { accept(): void }).accept();
        let open = true;
        ws.addEventListener("message", (event) => {
          if (open && event.data !== "pong") onFrame(JSON.parse(String(event.data)) as GateFrame);
        });
        return {
          send(frame) {
            try {
              if (open) ws.send(JSON.stringify({ schemaVersion: 1, ...frame }));
            } catch {
              // closed meanwhile; the tab rejoins
            }
          },
          close() {
            if (!open) return;
            open = false;
            try {
              ws.close(1000);
            } catch {
              // already closed
            }
          },
        };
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
          await fetchIn(`${ORIGIN}/gate/body?entry=${entry?.id}`)
        ).json()) as StoredBody;
      },
      wait: async (ms) => {
        await sleep(ms);
      },
      now: () => Date.now(),
      close: () => client.close(),
    };
  }

  for (let seed = FROM; seed < FROM + SEEDS; seed++)
    it(`§11a gates 1–7 on a live body: three people, an observer and an agent, seed ${seed}`, async () => {
      const t = await target();
      try {
        const report = await phaseDGate(t, { seed });
        console.log(JSON.stringify(report));
        expect(report.failures).toEqual([]);
        // The run exercised what it judges (counts the seed fixes, not the runner's speed).
        expect(report.batches).toBeGreaterThan(0);
        expect(report.checkpoints).toBeGreaterThan(0);
        expect(report.agent.calls).toBeGreaterThan(0);
      } finally {
        await t.close();
      }
    }, 300_000);
});
