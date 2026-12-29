/** RFC-0059 §4.4 (#677): the squash's pure rules: labels, sessions, runs and split groups. */
import type { Actor } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import {
  isAutomaticLabel,
  SQUASH_GAP_MS,
  SQUASH_GROUP,
  type SquashRow,
  squashAfterMs,
  squashGroups,
} from "../src/squash/rules.ts";

const agent = (id: string): Actor => ({ kind: "agent", id, name: `Agent ${id}` });
const row = (id: string, at: number, over: Partial<SquashRow> = {}): SquashRow => ({
  id,
  createdAt: new Date(at).toISOString(),
  reason: "agentMutation",
  label: null,
  actor: agent("a"),
  metadata: null,
  published: 0,
  hasTree: true,
  settled: false,
  authors: [],
  runIds: [],
  ...over,
});
const said = (rows: readonly SquashRow[]) =>
  squashGroups(rows).map((g) => `${g.members.join(" ")} > ${g.target}`);

describe("squash rules", () => {
  it("reads the setting's days, and nothing else", () => {
    expect(squashAfterMs("P30D")).toBe(30 * 86_400_000);
    for (const bad of ["P0D", "P1M", "P1000D", "PT1H", "P30D ", "30D", ""])
      expect(squashAfterMs(bad)).toBeUndefined();
  });

  it("knows the labels tools give from the ones people and agents give", () => {
    const a = agent("a");
    expect(isAutomaticLabel(null, a)).toBe(true);
    expect(isAutomaticLabel("update_page by Agent a", a)).toBe(true);
    expect(isAutomaticLabel("gates by Agent a", a)).toBe(true);
    expect(isAutomaticLabel("edit_body by agent_1", { kind: "agent", id: "agent_1" })).toBe(true);
    for (const named of [
      "",
      "Before the redesign",
      "Checked by Agent a",
      " by Agent a",
      "update_page by Agent b",
      "update page by Agent a",
      "Live room: agents' session ended",
      "Page proposal from Agent a, accepted",
    ])
      expect(isAutomaticLabel(named, a)).toBe(false);
  });

  it("a session ends after ten quiet minutes; two agents at work do not end each other's", () => {
    const b = { actor: agent("b") };
    expect(
      said([
        row("a1", 0),
        row("b1", 1000, b),
        row("a2", SQUASH_GAP_MS),
        row("b2", 2 * SQUASH_GAP_MS, b),
        row("a3", 2 * SQUASH_GAP_MS),
        row("a4", 3 * SQUASH_GAP_MS + 1),
      ]),
    ).toEqual(["a1 a2 > a3"]);
  });

  it("a snapshot that stays ends every group; a folded one or a target is passed over", () => {
    expect(
      said([
        row("a1", 0),
        row("a2", 1),
        row("m", 2, { reason: "manual" }),
        row("a3", 3),
        row("old", 4, { settled: true, hasTree: false }),
        row("a4", 5),
        row("live", 6, { published: 1 }),
        row("a5", 7),
        row("imported", 8, { published: null }),
        row("a6", 9),
      ]),
    ).toEqual(["a1 > a2", "a3 > a4"]);
  });

  it("a run is one group however long it pauses, whoever its actor was", () => {
    const run = { runIds: ["run_1"] };
    expect(
      said([
        row("r1", 0, run),
        row("a1", 1),
        row("r2", 5 * SQUASH_GAP_MS, { ...run, actor: agent("b") }),
        row("r3", 50 * SQUASH_GAP_MS, run),
      ]),
    ).toEqual(["r1 r2 > r3"]);
  });

  it("keeps a snapshot with changes of several authors, and it ends every group (#945)", () => {
    const mine = ["agent a"];
    expect(
      said([
        row("a1", 0, { authors: mine }),
        row("a2", 1, { authors: mine }),
        row("both", 2, { authors: ["agent a", "human h"] }),
        row("a3", 3, { authors: mine }),
        row("a4", 4),
      ]),
    ).toEqual(["a1 > a2", "a3 > a4"]);
  });

  it("keeps a snapshot several runs name, and it ends every group", () => {
    const run = (...runIds: string[]) => ({ runIds });
    expect(
      said([
        row("r1", 0, run("run_1")),
        row("r2", 1, run("run_1")),
        row("both", 2, run("run_1", "run_2")),
        row("r3", 3, run("run_1")),
        row("r4", 4, run("run_1")),
      ]),
    ).toEqual(["r1 > r2", "r3 > r4"]);
  });

  it("one author's changes in another's snapshot fold only into that author's", () => {
    const by = (who: string, over: Partial<SquashRow> = {}) => ({ authors: [who], ...over });
    const run = { runIds: ["run_1"] };
    // A room's snapshots: the room takes them, one agent or another wrote what is in them.
    const room = {
      actor: { kind: "system", id: "sys_liveroom" } as Actor,
      label: "Live room: agents' session ended",
    };
    expect(
      said([
        row("x1", 0, by("agent x", room)),
        row("y1", 1, by("agent y", room)),
        row("x2", 2, by("agent x", room)),
      ]),
    ).toEqual(["x1 > x2"]);
    expect(
      said([
        row("a1", 0, by("agent a")),
        row("hers", 1, by("human h")),
        row("a2", 2, by("agent a")),
        row("r1", 3, by("agent a", run)),
        row("hers in it", 4, by("human h", run)),
        row("r2", 5, by("agent b", { ...run, actor: agent("b") })),
      ]),
    ).toEqual(["a1 > a2", "r1 > r2"]);
  });

  it("splits a long group, each part into its own last snapshot", () => {
    const groups = squashGroups(
      Array.from({ length: SQUASH_GROUP + 2 }, (_, i) => row(`s${i}`, i * 1000)),
    );
    expect(groups.map((g) => [g.members.length, g.target])).toEqual([
      [SQUASH_GROUP - 1, `s${SQUASH_GROUP - 1}`],
      [1, `s${SQUASH_GROUP + 1}`],
    ]);
  });
});
