/**
 * Phase D's measurements (`crowd.ts`, `presence.ts`) on the swarm Worker (`../phase-b/worker.ts`):
 * the real `WorkspaceRoom` over D1, on Miniflare (`../miniflare.ts`) and on the workerd cluster
 * (`../cluster.ts`). People's tabs join with `bodies=1` over real WebSockets, so the gate's
 * `Typist` and `Observer` run unchanged; agents write with phase B's `/write` (`edit_body`, as the
 * MCP server sends it to the room). The clock is real.
 */
import type { ContentEntry, LiveActor } from "@cloudhal/core-contracts";
import { encodeActor } from "../../../../cloudflare/src/live-protocol.ts";
import type { Seeded } from "../phase-b/ledger.ts";
import { getJson, type SwarmTarget, sleep } from "../phase-b/target.ts";
import type { BodyGateTarget, GateFrame, PersonLink, StoredBody } from "./target.ts";

/** A site at `bodies` with one article of `blocks` paragraphs. */
export async function seedBodies(t: SwarmTarget, blocks: number): Promise<Seeded> {
  const res = await t.fetch(t.up()[0] ?? 0, `/seed?blocks=${blocks}&bodies=1`, { method: "POST" });
  if (!res.ok) throw new Error(`seed: ${res.status}`);
  return (await res.json()) as Seeded;
}

export interface SwarmLinks {
  /** Sockets that closed without being asked to, and frames that did not parse. */
  errors: number;
}

/** The gate's target over the swarm Worker: joins and reads only (agents use `/write`). */
export function swarmBodyTarget(
  t: SwarmTarget,
  seed: Seeded,
  counts: SwarmLinks = { errors: 0 },
): BodyGateTarget {
  let joined = 0;
  return {
    agentId: "",
    seed: () => Promise.reject(new Error("seeded by seedBodies")),
    call: () => Promise.reject(new Error("agents use /write")),
    async join(actor: LiveActor, onFrame: (frame: GateFrame) => void): Promise<PersonLink> {
      const up = t.up();
      const via = up[joined++ % up.length] ?? 0;
      const ws = await t.socket(
        via,
        `/connect?site=${seed.siteId}&entry=${seed.entryId}&role=editor&bodies=1&actor=${encodeActor(actor)}`,
      );
      let closing = false;
      ws.onMessage((text) => {
        try {
          onFrame(JSON.parse(text) as GateFrame);
        } catch {
          counts.errors++;
        }
      });
      ws.onClose(() => {
        if (!closing) counts.errors++;
      });
      return {
        send: (frame) => ws.send(JSON.stringify({ schemaVersion: 1, ...frame })),
        close: () => {
          closing = true;
          ws.close();
        },
      };
    },
    async stored(): Promise<StoredBody> {
      const s = await getJson<{ entry: ContentEntry; proposals: { id: string; actor: string }[] }>(
        t,
        `/entry?entry=${seed.entryId}`,
      );
      return { entry: s.entry, audit: [], proposals: s.proposals };
    },
    wait: async (ms) => {
      await sleep(ms);
    },
    now: () => performance.now(),
  };
}
