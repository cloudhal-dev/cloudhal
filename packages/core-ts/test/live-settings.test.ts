import { migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import {
  LIVE_LEVELS,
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
    expect(await live.settings("site_a")).toEqual({ siteId: "site_a", live: "off", rev: 0 });
    const first = await live.save("site_a", "presence", 0, "user_a");
    expect(first.before.rev).toBe(0);
    expect(first.after).toEqual({
      siteId: "site_a",
      live: "presence",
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
      ["bodies", 0],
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

  it("reads a level a later release wrote as the highest one known here", async () => {
    const { sql, live } = await store();
    await sql.run(
      "INSERT INTO live_settings (site_id, live, rev, updated_at, updated_by) VALUES ('site_a', 'bodies', 3, 'x', 'y')",
    );
    expect(await live.level("site_a")).toBe(LIVE_LEVELS[LIVE_LEVELS.length - 1]);
    await sql.close();
  });

  it("orders levels", () => {
    expect(liveAtLeast("presence", "off")).toBe(true);
    expect(liveAtLeast("off", "presence")).toBe(false);
    expect(liveAtLeast("presence", "presence")).toBe(true);
    // RFC-0058 B3: `coordination` comes after `presence`.
    expect(liveAtLeast("coordination", "presence")).toBe(true);
    expect(liveAtLeast("presence", "coordination")).toBe(false);
  });
});
