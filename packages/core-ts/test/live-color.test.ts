/** RFC-0058: an actor's colour is fixed per id and always a colour of the contract. */
import { describe, expect, it } from "vitest";
import { ACTOR_COLORS, actorColor } from "../src/live/index.ts";

describe("actorColor", () => {
  it("is stable per id, from the palette, and spreads ids over it", () => {
    expect(actorColor("agent_01J0EF56GH")).toBe(actorColor("agent_01J0EF56GH"));
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const color = actorColor(`agent_${String(i).padStart(8, "0")}`);
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(ACTOR_COLORS).toContain(color);
      seen.add(color);
    }
    expect(seen.size).toBeGreaterThan(ACTOR_COLORS.length / 2);
  });
});
