/**
 * RFC-0058 phase C's gate verdict (`bench/live/phase-c/checks.ts`) on hand-made runs: a clean run
 * passes, and each way the room could fail the gate is caught — a commit seen twice, a field set
 * that silently overwrote a fresh change, a `field_moved` that was not about a fresh change, a
 * proposal whose value reached the page, an op with no audit row, copies that diverged. The real
 * runs are `packages/api/test/live-gate-c.test.ts` and `packages/cloudflare/test/
 * live-gate-c-workerd.test.ts`.
 */
import type { LiveActor, Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { checkGate, type GateInput } from "../bench/live/phase-c/checks.ts";
import { Ledger } from "../bench/live/phase-c/ledger.ts";
import { gatePageInput, headingPath } from "../bench/live/phase-c/page.ts";
import type { Person } from "../bench/live/phase-c/people.ts";
import { Replica } from "../bench/live/phase-c/replica.ts";
import type { GateFrame, StoredState } from "../bench/live/phase-c/target.ts";

const human = (id: string, name: string): LiveActor => ({
  kind: "human",
  id,
  name,
  color: "#2f6fdb",
});
const ADA = human("user_ada", "Ada");
const BOB = human("user_bob", "Bob");
const AGENT = "agent_one";
const T0 = Date.parse("2026-12-09T10:00:00Z");

const seed = (): Page =>
  ({ ...gatePageInput("site_x"), id: "page_x", rev: 3, schemaVersion: 1 }) as unknown as Page;

/** Two people whose copies received `frames`; the ledger and store as a clean run left them. */
function run(frames: GateFrame[]) {
  const people = [ADA, BOB].map((actor) => {
    const replica = new Replica(actor.name, seed());
    replica.apply({ kind: "welcome", version: 0 });
    for (const f of frames) replica.apply(structuredClone(f));
    return { actor, replica } as unknown as Person;
  });
  const page = structuredClone(people[0]?.replica.page as Page);
  const stored: StoredState = { page, audit: [], proposals: [] };
  return { people, stored, ledger: new Ledger() };
}

const patched = (rev: number, actor: LiveActor, value: string, batchId?: string): GateFrame => ({
  kind: "pagePatched",
  rev,
  actor,
  ops: [{ op: "replace", path: headingPath(0, 0), value }],
  ...(batchId ? { batchId } : {}),
});
const delta = (field: string, value: string, actor: LiveActor, at: number): GateFrame => ({
  kind: "fieldDelta",
  fields: [{ field, value, hash: `h-${value}`, actor, at: new Date(at).toISOString() }],
});

/** A clean run: Ada's batch (rev 1), Bob's title (seq 2), the agent's write (rev 3). */
function clean(): GateInput {
  const frames = [
    patched(1, ADA, "Ada-1", "tab-Ada:g1:1"),
    delta("title", "Bob title", BOB, T0),
    patched(3, { ...BOB, kind: "agent", id: AGENT }, "Agent-1"),
  ];
  const { people, stored, ledger } = run(frames);
  ledger.patches.push({
    actorId: ADA.id,
    batchId: "tab-Ada:g1:1",
    rev: 0,
    path: headingPath(0, 0),
    value: "Ada-1",
    sentAt: T0,
    answer: { status: "applied", rev: 1, ms: 5 },
  });
  ledger.sets.push({
    actorId: BOB.id,
    field: "title",
    value: "Bob title",
    baseHash: "h-seed",
    sentAt: T0,
    answer: { status: "applied", at: T0, ms: 5 },
  });
  ledger.calls.push(
    {
      value: "Agent-1",
      path: headingPath(0, 0),
      ms: 9,
      notices: [],
      outcome: { status: "applied", seq: 3, pending: true },
    },
    {
      value: "Agent-2",
      path: headingPath(1, 0),
      ms: 9,
      notices: ["downgraded_to_proposal"],
      outcome: { status: "proposed", id: "pp_1" },
    },
  );
  stored.audit = [
    { seq: 1, actor_id: ADA.id, tool: "page_patch" },
    { seq: 2, actor_id: BOB.id, tool: "field_set" },
    { seq: 3, actor_id: AGENT, tool: "patch_draft" },
  ];
  stored.proposals = [{ id: "pp_1", actorId: AGENT, patches: 1 }];
  return { ledger, people, agentId: AGENT, stored, lateVersion: 3 };
}

describe("phase C gate verdict", () => {
  it("passes a clean run", () => {
    expect(checkGate(clean())).toEqual([]);
  });

  it("catches a commit a copy saw twice, and an op without its audit row", () => {
    const input = clean();
    input.people[0]?.replica.apply(patched(4, ADA, "Ada-1", "tab-Ada:g1:1"));
    input.stored.audit = input.stored.audit.filter((a) => a.seq !== 3);
    const out = checkGate(input).join("\n");
    expect(out).toContain("Ada saw batch tab-Ada:g1:1 2 times");
    expect(out).toContain("the agent's seq 3 has 0 audit rows");
  });

  it("catches a set that overwrote someone else's fresh change unseen", () => {
    const input = clean();
    for (const p of input.people) p.replica.apply(delta("title", "Ada title", ADA, T0 + 1_000));
    input.ledger.sets.push({
      actorId: ADA.id,
      field: "title",
      value: "Ada title",
      baseHash: "h-seed",
      sentAt: T0 + 900,
      answer: { status: "applied", at: T0 + 1_000, ms: 5 },
    });
    input.stored.audit.push({ seq: 4, actor_id: ADA.id, tool: "field_set" });
    input.stored.page = structuredClone(input.people[0]?.replica.page as Page);
    expect(checkGate(input).join("\n")).toContain(
      `user_ada's "Ada title" overwrote user_bob's change of title from 1000 ms before, unseen`,
    );
  });

  it("catches a field_moved about a change older than 5 s, or about the sender's own", () => {
    const input = clean();
    input.ledger.sets.push(
      {
        actorId: ADA.id,
        field: "title",
        value: "late",
        baseHash: "h-seed",
        sentAt: T0 + 8_000,
        answer: {
          status: "moved",
          by: BOB.id,
          hash: "h-Bob title",
          value: "Bob title",
          receivedAt: T0 + 8_000,
        },
      },
      {
        actorId: BOB.id,
        field: "title",
        value: "own",
        baseHash: "h-seed",
        sentAt: T0 + 100,
        answer: {
          status: "moved",
          by: BOB.id,
          hash: "h-Bob title",
          value: "Bob title",
          receivedAt: T0 + 200,
        },
      },
    );
    const out = checkGate(input).join("\n");
    expect(out).toContain("field_moved for title 8000 ms after the change");
    expect(out).toContain("user_bob was told its own change moved title");
  });

  it("catches a proposal that reached the page, or was stored twice", () => {
    const input = clean();
    const leaked = patched(4, { ...BOB, kind: "agent", id: AGENT }, "Agent-2");
    for (const p of input.people) p.replica.apply(leaked);
    input.stored.proposals.push({ id: "pp_1", actorId: AGENT, patches: 1 });
    const out = checkGate(input).join("\n");
    expect(out).toContain(`the proposed "Agent-2" reached Ada's page`);
    expect(out).toContain("a page proposal is stored twice");
  });

  it("catches copies that diverged from the store, a refusal and a late tab behind", () => {
    const input = clean();
    input.people[1]?.replica.apply(delta("seo.description", "only Bob saw this", BOB, T0));
    input.ledger.rejected.push({ actorId: ADA.id, code: "structure_changed" });
    input.lateVersion = 1;
    const out = checkGate(input).join("\n");
    expect(out).toContain("Bob's page is not the stored page");
    expect(out).toContain("user_ada was refused: structure_changed");
    expect(out).toContain("a late tab was welcomed at 1, Ada holds 3");
  });
});
