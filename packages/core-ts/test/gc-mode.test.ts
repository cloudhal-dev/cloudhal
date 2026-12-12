/**
 * RFC-0059 3a-C (#767): `CLOUDHAL_GC`'s grammar, the job's schedule and refusal, the report line,
 * and the linear scanner for snapshot ids in approval and release text.
 */
import { describe, expect, it } from "vitest";
import { describeGcReport, everyFiveMinutesAtThree, gcJob } from "../src/gc/job.ts";
import {
  describeGcModes,
  GC_DEFAULT_MODES,
  GcModeError,
  parseGcModes,
  reportOnly,
} from "../src/gc/mode.ts";
import { snapshotIdsIn } from "../src/gc/roots.ts";
import { GC_BUDGETS, type GcReport } from "../src/gc/state.ts";

describe("CLOUDHAL_GC", () => {
  it("defaults: on for buckets, packs, bundles and media; report for bodies (#769, #787)", () => {
    for (const raw of [undefined, "", "  "]) expect(parseGcModes(raw)).toEqual(GC_DEFAULT_MODES);
    expect(describeGcModes(GC_DEFAULT_MODES)).toBe(
      "buckets:on,packs:on,bundles:on,bodies:report,media:on",
    );
  });

  it("a plain mode sets every phase; items set one each, later ones winning", () => {
    expect(new Set(Object.values(parseGcModes("off")))).toEqual(new Set(["off"]));
    expect(parseGcModes("packs:on,bodies:report")).toEqual({
      ...GC_DEFAULT_MODES,
      packs: "on",
      bodies: "report",
    });
    expect(parseGcModes(" Report , packs : ON ")).toEqual({
      buckets: "report",
      packs: "on",
      bundles: "report",
      bodies: "report",
      media: "report",
    });
    expect(parseGcModes("bodies:on,bodies:off").bodies).toBe("off");
  });

  it("refuses an unknown phase or value loudly", () => {
    for (const raw of ["yes", "bodys:on", "bodies:maybe", "packs:", ":on", "x".repeat(201)])
      expect(() => parseGcModes(raw)).toThrow(GcModeError);
    expect(() => parseGcModes("bodys:on")).toThrow(/unknown phase "bodys"/);
  });

  it("--dry-run turns on into report and keeps off", () => {
    expect(reportOnly(parseGcModes("on,media:off"))).toEqual({
      buckets: "report",
      packs: "report",
      bundles: "report",
      bodies: "report",
      media: "off",
    });
  });
});

describe("gc.sweep", () => {
  it("runs every five minutes at 3:15 past the mark", () => {
    const at = (iso: string) => everyFiveMinutesAtThree(new Date(iso)).toISOString();
    expect(at("2026-12-12T10:00:00.000Z")).toBe("2026-12-12T10:03:15.000Z");
    expect(at("2026-12-12T10:03:15.000Z")).toBe("2026-12-12T10:08:15.000Z");
    expect(at("2026-12-12T10:07:00.000Z")).toBe("2026-12-12T10:08:15.000Z");
  });

  it("declares its budget as its cost, and refuses a bad CLOUDHAL_GC when built", () => {
    const o = { sql: {} as never, blobs: () => ({}) as never, log: () => {} };
    expect(gcJob({ ...o, paid: false, gc: undefined }).cost).toBeGreaterThan(
      GC_BUDGETS.free.statements,
    );
    expect(gcJob({ ...o, paid: true, gc: "on" }).name).toBe("gc.sweep");
    expect(() => gcJob({ ...o, paid: true, gc: "bodies:yes" })).toThrow(GcModeError);
  });

  it("prints each step's counts and every skip, roots_over_budget included", () => {
    const step = { examined: 3, candidates: 1, kept: 0, deleted: 1, bytes: 10, done: true };
    const report: GcReport = {
      started: "2026-12-12T10:00:00.000Z",
      modes: describeGcModes(GC_DEFAULT_MODES),
      steps: {
        buckets: { ...step, mode: "report", deleted: 0 },
        packs: { ...step, mode: "on", deleted: 0, candidates: 0, skipped: "roots_over_budget" },
        bodies: { ...step, mode: "on" },
        media: { ...step, mode: "off" },
      },
    };
    const line = describeGcReport("site_abcdef", report, true);
    expect(line).toContain("buckets report: 3 examined, 1 would go (10 bytes)");
    expect(line).toContain("packs on skipped (roots_over_budget)");
    expect(line).toContain("bodies on: 3 examined, 1 deleted (10 bytes)");
    expect(line).toContain("media off");
    expect(line.endsWith("(more next run)")).toBe(true);
  });
});

describe("snapshotIdsIn", () => {
  it("finds every snap_ id in free text, and nothing shorter than an id", () => {
    expect(snapshotIdsIn('{"snapshotId":"snap_01HZX8K3Q9","x":"snap_ab"} snap_ZZZZZZ.')).toEqual([
      "snap_01HZX8K3Q9",
      "snap_ZZZZZZ",
    ]);
  });

  it("is linear on 100k characters of adversarial input", () => {
    const text = "snap_".repeat(20_000) + "a".repeat(100_000);
    const started = performance.now();
    snapshotIdsIn(text);
    snapshotIdsIn("snap_a".repeat(20_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
