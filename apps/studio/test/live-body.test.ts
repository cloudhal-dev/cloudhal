/**
 * RFC-0058 phase D5: Studio's body sync routes the room's body frames to the editor's port and
 * judges "Saved" from the room's checkpoints. A fake port stands in for the editor (its own tests
 * are `packages/ui/test/live-body.test.tsx`); timers are fake.
 */
import type { LiveFrame } from "@cloudhal/core-contracts";
import type { LiveBodyPort, LiveBodyStatus, LiveCommittedFrame } from "@cloudhal/ui/editor";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BodySync } from "../src/lib/live-body.ts";

const DOC = { type: "doc", content: [{ type: "paragraph", attrs: { blockId: "b_1" } }] };

function fakePort() {
  const calls: string[] = [];
  const received: LiveCommittedFrame[] = [];
  let status: LiveBodyStatus | undefined;
  const port: LiveBodyPort = {
    begin: (body, session) => {
      calls.push(`begin ${body.version} ${session}`);
      status = { version: body.version, unconfirmed: 0 };
    },
    receive: (frame) => {
      received.push(frame);
    },
    resend: () => {
      calls.push("resend");
    },
    status: () => status,
  };
  return {
    port,
    calls,
    received,
    set: (s: LiveBodyStatus) => {
      status = s;
    },
  };
}

function setup() {
  const sent: Record<string, unknown>[] = [];
  const events: string[] = [];
  const sync = new BodySync({
    send: (frame) => {
      sent.push(frame);
      return true;
    },
    resync: () => events.push("resync"),
    changed: () => events.push("changed"),
    refused: (r) => events.push(`refused ${r.code}`),
    recovery: (rev) => events.push(`recovery ${rev}`),
    clientId: "tab_1",
  });
  return { sync, sent, events };
}

const welcome = (body?: { version: number; doc?: unknown }) =>
  ({ schemaVersion: 1, kind: "welcome", seq: 1, presence: [], ...(body ? { body } : {}) }) as never;
const notice = (code: string, extra: Record<string, unknown> = {}) =>
  ({ schemaVersion: 1, kind: "notice", seq: 2, code, ...extra }) as LiveFrame;
const steps = (version: number): LiveFrame =>
  ({
    schemaVersion: 1,
    kind: "bodySteps",
    seq: 3,
    version,
    steps: [{ stepType: "replace", from: 1, to: 1 }],
    actor: { kind: "person", id: "usr_2", name: "Ada" },
  }) as never;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("BodySync", () => {
  it("is not live without a body in the welcome (the editor saves over REST)", () => {
    const { sync } = setup();
    sync.receive(welcome());
    expect(sync.live).toBe(false);
    expect(sync.state).toBe("idle");
  });

  it("keeps the room's document and what follows until the editor connects", () => {
    const { sync } = setup();
    sync.receive(welcome({ version: 4, doc: DOC }));
    expect(sync.receive(steps(4))).toBe(true);
    expect(sync.live).toBe(true);
    const fake = fakePort();
    sync.host.connect(fake.port);
    expect(fake.calls).toEqual(["begin 4 s1"]);
    expect(fake.received.map((f) => [f.kind, f.version])).toEqual([["bodySteps", 4]]);
    // A later document starts a new session, so batch ids never repeat.
    sync.receive(welcome({ version: 9, doc: DOC }));
    expect(fake.calls.at(-1)).toBe("begin 9 s2");
  });

  it("says its version in hello, resends after a catch-up welcome and resyncs when told", () => {
    const { sync, events } = setup();
    expect(sync.hello()).toEqual({});
    sync.receive(welcome({ version: 4, doc: DOC }));
    const fake = fakePort();
    sync.host.connect(fake.port);
    fake.set({ version: 6, unconfirmed: 1, inflight: "tab_1:s1:1" });
    expect(sync.hello()).toEqual({ bodyVersion: 6 });
    sync.receive(welcome({ version: 8 }));
    expect(fake.calls.at(-1)).toBe("resend");
    const resync = { schemaVersion: 1, kind: "rejected", seq: 5, code: "resync", issues: [] };
    expect(sync.receive(resync as never)).toBe(true);
    expect(events).toContain("resync");
    const gone = { ...resync, code: "room_unavailable" };
    expect(sync.receive(gone as never)).toBe(true);
    expect(sync.live).toBe(false);
  });

  it("sends the editor's batches as steps frames", () => {
    const { sync, sent } = setup();
    expect(sync.host.clientId).toBe("tab_1");
    sync.host.send({ version: 3, steps: [], clientId: "tab_1", batchId: "tab_1:s1:1" });
    expect(sent).toEqual([
      { kind: "steps", version: 3, steps: [], clientId: "tab_1", batchId: "tab_1:s1:1" },
    ]);
  });

  it("makes a random client id the room accepts", () => {
    const sync = new BodySync({
      send: () => true,
      resync: () => {},
      changed: () => {},
      refused: () => {},
      recovery: () => {},
    });
    expect(sync.host.clientId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  it("shows Saved only once a stored checkpoint covers the person's last own step", () => {
    const { sync, events } = setup();
    sync.receive(welcome({ version: 4, doc: DOC }));
    const fake = fakePort();
    sync.host.connect(fake.port);
    expect(sync.state).toBe("idle");
    fake.set({ version: 5, unconfirmed: 1, inflight: "tab_1:s1:1" });
    expect(sync.state).toBe("saving");
    // Committed at version 7, but the last checkpoint holds only up to 6.
    fake.set({ version: 7, unconfirmed: 0, own: 7 });
    sync.host.changed();
    sync.receive(notice("saved", { version: 6 }));
    expect(sync.state).toBe("saving");
    sync.receive(notice("save_refused", { version: 7 }));
    expect(sync.saveRefused).toBe(true);
    expect(sync.state).toBe("saving");
    sync.receive(notice("recovery_saved", { version: 7, rev: 12 }));
    expect(sync.state).toBe("saved");
    expect(sync.saveRefused).toBe(false);
    expect(events).toContain("recovery 12");
  });

  it("sends the batch in flight again after slow_down's wait", () => {
    const { sync } = setup();
    sync.receive(welcome({ version: 1, doc: DOC }));
    const fake = fakePort();
    sync.host.connect(fake.port);
    sync.receive(notice("slow_down", { retryAfterMs: 500 }));
    vi.advanceTimersByTime(499);
    expect(fake.calls).not.toContain("resend");
    vi.advanceTimersByTime(1);
    expect(fake.calls).toContain("resend");
  });

  it("starts an editor that connects again from the room's document and what followed", () => {
    const { sync, events } = setup();
    sync.receive(welcome({ version: 1, doc: DOC }));
    const first = fakePort();
    const off = sync.host.connect(first.port);
    sync.receive(steps(1));
    off();
    const second = fakePort();
    sync.host.connect(second.port);
    expect(second.calls).toEqual(["begin 1 s2"]);
    expect(second.received.map((f) => f.version)).toEqual([1]);
    expect(events).not.toContain("resync");
  });
});
