/**
 * RFC-0058 A5's admission rules without a runtime: join tokens and signed actor headers (HKDF
 * keys from the session secret, HMAC-SHA-256), single use, the frame rate and the rejoin clock,
 * and the own grant a person's own-only edit join carries (#619).
 */
import type { LiveActor } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  CLIENT_FRAMES_PER_SECOND,
  FRAME_STRIKES,
  FrameRate,
  JOIN_TTL_MS,
  joinDue,
  joinWake,
  liveKey,
  lobbyKey,
  mintJoin,
  REJOIN_NOTICE_MS,
  ReplayCache,
  readJoin,
  roomKey,
  signActor,
  verifyActor,
} from "../src/live/index.ts";

/** Generated per run: tests never carry a fixed secret. */
const secret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const ROOM = roomKey({ siteId: "site_01HZX8K3Q9", kind: "page", nodeId: "page_01J0CD34EF" });
const ADA: LiveActor = { kind: "human", id: "user_01HZX9AA11", name: "Ada", color: "#2f6fdb" };
const NOW = Date.parse("2026-12-07T15:00:00Z");
const claims = (exp = NOW + 60_000) => ({
  jti: crypto.randomUUID(),
  room: ROOM,
  actorId: ADA.id,
  access: "edit" as const,
  fingerprint: "live-a.1",
  exp,
});

describe("join tokens", () => {
  it("read back under the same key until they expire", async () => {
    const key = await liveKey(secret(), "join");
    const c = claims();
    const token = await mintJoin(key, c);
    expect(await readJoin(key, token, NOW)).toEqual(c);
    expect(await readJoin(key, token, c.exp)).toBeUndefined();
  });

  it("are nothing under another secret, another purpose, or tampered", async () => {
    const s = secret();
    const key = await liveKey(s, "join");
    const token = await mintJoin(key, claims());
    expect(await readJoin(await liveKey(secret(), "join"), token, NOW)).toBeUndefined();
    // The actor key derives from the same secret but is another key.
    expect(await readJoin(await liveKey(s, "actor"), token, NOW)).toBeUndefined();
    const [payload, mac] = token.split(".") as [string, string];
    const forged = JSON.parse(atob(payload.replaceAll("-", "+").replaceAll("_", "/")));
    forged.access = "edit";
    forged.actorId = "user_01HZX9BB22";
    const repacked = btoa(JSON.stringify(forged))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    expect(await readJoin(key, `${repacked}.${mac}`, NOW)).toBeUndefined();
    for (const bad of ["", ".", "a.b.c", `${payload}.`, `${"x".repeat(9000)}.${mac}`, null])
      expect(await readJoin(key, bad, NOW)).toBeUndefined();
  });

  it("refuse a secret shorter than 32 bytes", () => {
    expect(() => liveKey("short", "join")).toThrow(/32 bytes/);
  });
});

describe("signed actor headers", () => {
  it("carry the actor for their room only, until they expire", async () => {
    const key = await liveKey(secret(), "actor");
    const conn = crypto.randomUUID();
    const header = await signActor(key, {
      actor: ADA,
      access: "view",
      room: ROOM,
      exp: NOW + 60_000,
      conn,
      until: NOW + JOIN_TTL_MS,
    });
    expect(await verifyActor(key, header, ROOM, NOW)).toMatchObject({ actor: ADA, conn });
    expect(await verifyActor(key, header, lobbyKey("site_01HZX8K3Q9"), NOW)).toBeUndefined();
    expect(await verifyActor(key, header, ROOM, NOW + 60_000)).toBeUndefined();
  });

  it("are nothing for an actor outside the contract, even when signed", async () => {
    const key = await liveKey(secret(), "actor");
    const actor = { ...ADA, email: "ada@example.com" } as unknown as LiveActor;
    const header = await signActor(key, { actor, access: "edit", room: ROOM, exp: NOW + 1_000 });
    expect(await verifyActor(key, header, ROOM, NOW)).toBeUndefined();
  });

  it("carry a role for a person only (RFC-0058 §6)", async () => {
    const key = await liveKey(secret(), "actor");
    const signed = {
      access: "edit" as const,
      room: ROOM,
      exp: NOW + 1_000,
      role: "editor" as const,
    };
    const person = await signActor(key, { ...signed, actor: ADA });
    expect(await verifyActor(key, person, ROOM, NOW)).toMatchObject({ role: "editor" });
    const agent: LiveActor = { ...ADA, kind: "agent", id: "key_01J0EF56GH" };
    const forged = await signActor(key, { ...signed, actor: agent });
    expect(await verifyActor(key, forged, ROOM, NOW)).toBeUndefined();
  });

  it("carry an own grant for a person's edit join only (#619)", async () => {
    const key = await liveKey(secret(), "actor");
    const own = { level: "draft" as const, author: { kind: "human" as const, id: ADA.id } };
    const signed = { actor: ADA, access: "edit" as const, room: ROOM, exp: NOW + 1_000, own };
    expect(await verifyActor(key, await signActor(key, signed), ROOM, NOW)).toMatchObject({ own });
    const view = await signActor(key, { ...signed, access: "view" });
    expect(await verifyActor(key, view, ROOM, NOW)).toBeUndefined();
    const agent: LiveActor = { ...ADA, kind: "agent", id: "key_01J0EF56GH" };
    expect(
      await verifyActor(key, await signActor(key, { ...signed, actor: agent }), ROOM, NOW),
    ).toBeUndefined();
    for (const bad of [
      { level: "all", author: own.author },
      { level: "own", author: { kind: "human", id: "not an id" } },
      { level: "own", author: own.author, extra: true },
    ]) {
      const header = await signActor(key, { ...signed, own: bad as never });
      expect(await verifyActor(key, header, ROOM, NOW)).toBeUndefined();
    }
  });
});

describe("per connection", () => {
  it("takes a token id once while it is valid", () => {
    const cache = new ReplayCache(4);
    expect(cache.take("jti-aaaaaaaaaaaaaaaa", NOW + 60_000, NOW)).toBe(true);
    expect(cache.take("jti-aaaaaaaaaaaaaaaa", NOW + 60_000, NOW + 1)).toBe(false);
    for (let i = 0; i < 10; i++) cache.take(`jti-${i}-bbbbbbbbbbbbbbb`, NOW + 60_000, NOW);
    // Bounded: an old id may be forgotten once the cache is full of live ones.
    expect(cache.take(`jti-${9}-bbbbbbbbbbbbbbb`, NOW + 60_000, NOW)).toBe(false);
  });

  it("allows 30 frames a second, then slow_down once per window, then close", () => {
    const rate = new FrameRate();
    for (let i = 0; i < CLIENT_FRAMES_PER_SECOND; i++) expect(rate.admit(NOW).kind).toBe("ok");
    expect(rate.admit(NOW + 400)).toEqual({ kind: "slow_down", retryAfterMs: 600, notify: true });
    expect(rate.admit(NOW + 500)).toMatchObject({ kind: "slow_down", notify: false });
    let t = NOW;
    let last = rate.admit(t);
    for (let w = 1; w < FRAME_STRIKES; w++) {
      t = NOW + w * 1_000;
      for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND; i++) last = rate.admit(t);
    }
    expect(last).toEqual({ kind: "close" });
    // A calm window clears the strikes.
    const calm = new FrameRate();
    for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND; i++) calm.admit(NOW);
    calm.admit(NOW + 5_000);
    for (let i = 0; i <= CLIENT_FRAMES_PER_SECOND; i++) last = calm.admit(NOW + 6_000);
    expect(last.kind).toBe("slow_down");
  });

  it("asks for the rejoin notice a minute before the join ends, then the close", () => {
    const until = NOW + JOIN_TTL_MS;
    expect(joinDue(until, false, until - REJOIN_NOTICE_MS - 1)).toBe("none");
    expect(joinDue(until, false, until - REJOIN_NOTICE_MS)).toBe("notice");
    expect(joinDue(until, true, until - 1)).toBe("none");
    expect(joinDue(until, true, until)).toBe("close");
    expect(joinWake(until, false)).toBe(until - REJOIN_NOTICE_MS);
    expect(joinWake(until, true)).toBe(until);
    expect(joinDue(undefined, false, NOW)).toBe("none");
  });
});
