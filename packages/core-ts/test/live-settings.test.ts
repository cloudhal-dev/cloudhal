import { migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import {
  isSelectableLevel,
  LIVE_LEVELS,
  LIVE_SELECTABLE,
  LiveSettingsError,
  LiveSettingsStore,
  liveAtLeast,
} from "../src/live-settings.ts";

async function store() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const now = () => new Date("2026-12-07T12:00:00Z");
  return { sql, live: new LiveSettingsStore(sql, { now }) };
}

describe("LiveSettingsStore (RFC-0058 §11)", () => {
  it("is off until saved, then CAS on rev", async () => {
    const { sql, live } = await store();
    expect(await live.settings("site_a")).toEqual({
      siteId: "site_a",
      live: "off",
      maxAgents: 50,
      rev: 0,
    });
    const first = await live.save("site_a", "presence", 0, "user_a");
    expect(first.before.rev).toBe(0);
    expect(first.after).toEqual({
      siteId: "site_a",
      live: "presence",
      maxAgents: 50,
      rev: 1,
      updatedAt: "2026-12-07T12:00:00.000Z",
      updatedBy: "user_a",
    });
    expect(await live.settings("site_a")).toEqual(first.after);
    expect(await live.level("site_b")).toBe("off");
    // a stale rev, and a second first save, change nothing
    await expect(live.save("site_a", "off", 0, "user_b")).rejects.toMatchObject({
      code: "conflict",
    });
    await expect(live.save("site_a", "off", 5, "user_b")).rejects.toBeInstanceOf(LiveSettingsError);
    expect((await live.save("site_a", "off", 1, "user_b")).after.rev).toBe(2);
    expect(await live.level("site_a")).toBe("off");
    await sql.close();
  });

  it("refuses unknown levels and bad revisions", async () => {
    const { sql, live } = await store();
    for (const [value, rev] of [
      ["later", 0],
      ["", 0],
      [true, 0],
      ["presence", -1],
      ["presence", 1.5],
    ] as const)
      await expect(live.save("site_a", value, rev, "user_a")).rejects.toMatchObject({
        code: "invalid",
      });
    expect((await live.settings("site_a")).rev).toBe(0);
    await sql.close();
  });

  it("saves maxAgents (B4b) within its range, and keeps it when a save leaves it out", async () => {
    const { sql, live } = await store();
    const first = await live.update("site_a", {
      live: "coordination",
      rev: 0,
      by: "user_a",
      maxAgents: 3,
    });
    expect(first.after).toMatchObject({ live: "coordination", maxAgents: 3, rev: 1 });
    expect((await live.save("site_a", "presence", 1, "user_a")).after.maxAgents).toBe(3);
    for (const maxAgents of [0, 1_001, 2.5, "9"])
      await expect(
        live.update("site_a", { live: "presence", rev: 2, by: "user_a", maxAgents }),
      ).rejects.toMatchObject({ code: "invalid" });
    expect(await live.settings("site_a")).toMatchObject({ maxAgents: 3, rev: 2 });
    await sql.close();
  });

  it("reads a level a later release wrote as the highest one known here", async () => {
    const { sql, live } = await store();
    await sql.run(
      "INSERT INTO live_settings (site_id, live, rev, updated_at, updated_by) VALUES ('site_a', 'later', 3, 'x', 'y')",
    );
    expect(await live.level("site_a")).toBe(LIVE_LEVELS[LIVE_LEVELS.length - 1]);
    await sql.close();
  });

  it("turns bodies on (RFC-0058 D7), saved and read back like any level", async () => {
    const { sql, live } = await store();
    expect(LIVE_LEVELS).toEqual(["off", "presence", "coordination", "bodies"]);
    expect(LIVE_SELECTABLE).toEqual(["off", "presence", "coordination", "bodies"]);
    expect(isSelectableLevel("bodies")).toBe(true);
    const on = await live.save("site_a", "bodies", 0, "user_a");
    expect(on.before).toMatchObject({ live: "off", rev: 0 });
    expect(on.after).toMatchObject({ live: "bodies", rev: 1, updatedBy: "user_a" });
    expect(await live.settings("site_a")).toMatchObject({ live: "bodies", maxAgents: 50, rev: 1 });
    // Turning it down is the rollback, and it can come back.
    await live.save("site_a", "coordination", 1, "user_a");
    expect(await live.level("site_a")).toBe("coordination");
    await live.save("site_a", "bodies", 2, "user_a");
    expect(await live.level("site_a")).toBe("bodies");
    await sql.close();
  });

  it("refuses a level a later phase holds back, and lets a site already there keep it", async () => {
    // Every known level is selectable today; the store's `selectable` plays a later phase's list.
    const sql = await BetterSqlite3Driver.open(":memory:");
    await migrate(sql, migrations);
    const selectable = ["off", "presence", "coordination"] as const;
    const live = new LiveSettingsStore(sql, { selectable });
    expect(isSelectableLevel("bodies", selectable)).toBe(false);
    for (const rev of [0, 1]) {
      const asked = live.save("site_a", "bodies", rev, "user_a");
      await expect(asked).rejects.toMatchObject({ code: "unavailable" });
    }
    await live.save("site_a", "coordination", 0, "user_a");
    await expect(live.save("site_a", "bodies", 1, "user_a")).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(await live.settings("site_a")).toMatchObject({ live: "coordination", rev: 1 });

    await sql.run(
      "INSERT INTO live_settings (site_id, live, rev, updated_at, updated_by) VALUES ('site_b', 'bodies', 3, 'x', 'y')",
    );
    expect(await live.level("site_b")).toBe("bodies");
    // A save that only changes maxAgents keeps it; turning it down is always allowed.
    const kept = await live.update("site_b", {
      live: "bodies",
      rev: 3,
      by: "user_a",
      maxAgents: 9,
    });
    expect(kept.after).toMatchObject({ live: "bodies", maxAgents: 9, rev: 4 });
    const down = await live.save("site_b", "coordination", 4, "user_a");
    expect(down.after).toMatchObject({ live: "coordination", rev: 5 });
    await expect(live.save("site_b", "bodies", 5, "user_a")).rejects.toMatchObject({
      code: "unavailable",
    });
    await sql.close();
  });

  it("orders levels", () => {
    expect(liveAtLeast("presence", "off")).toBe(true);
    expect(liveAtLeast("off", "presence")).toBe(false);
    expect(liveAtLeast("presence", "presence")).toBe(true);
    // RFC-0058 B3: `coordination` comes after `presence`.
    expect(liveAtLeast("coordination", "presence")).toBe(true);
    expect(liveAtLeast("presence", "coordination")).toBe(false);
    // Phase D: `bodies` comes last, so every gate below it holds at it.
    for (const level of ["off", "presence", "coordination", "bodies"] as const)
      expect(liveAtLeast("bodies", level)).toBe(true);
    expect(liveAtLeast("coordination", "bodies")).toBe(false);
  });
});
