import type { LiveFrame, Page, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { runPageGate } from "../src/live/gates/pages.ts";
import {
  isRestructure,
  type PageApplyResult,
  type PageCommit,
  PageSequencer,
  pageChangeOf,
  pagePatchedFrame,
  sectionChanges,
} from "../src/live/index.ts";
import { applyPatch, createCatalog, type PatchOp } from "../src/surfaces.ts";
import { agent, expectFrames, person } from "./live-fixtures.ts";

const ADA = person("user_01HZX9AA11", "Ada");
const BOB = person("user_01HZX9BB22", "Bob");
const BOT = agent("key_01J0EF56GH");
const catalog = createCatalog({ name: "blog" });

type Component = SurfaceSection["components"][number];

const heading = (id: string, text: string): Component => ({
  id,
  component: "Heading",
  props: { text, level: 2 },
});

const surface = (id: string, components: Component[]): SurfaceSection =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as SurfaceSection;

/** A surface whose root stack holds one heading per text (`<id>-0`, `<id>-1`, …). */
const stack = (id: string, texts: string[]): SurfaceSection =>
  surface(id, [
    { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
    ...texts.map((t, i) => heading(`h${i}`, t)),
  ]);

const pageOf = (sections: SurfaceSection[]): Page =>
  ({
    schemaVersion: 1,
    id: "page_home00001",
    siteId: "site_abc123",
    path: "/",
    title: "Home",
    locale: "en",
    status: "draft",
    sections,
    rev: 7,
    createdAt: "2026-10-15T00:00:00.000Z",
    updatedAt: "2026-10-15T00:00:00.000Z",
  }) as unknown as Page;

const twoSurfaces = () =>
  pageOf([stack("sec_a00001", ["A0", "A1", "A2"]), stack("sec_b00001", ["B0", "B1"])]);

const sequencer = (page = twoSurfaces(), window?: number) =>
  new PageSequencer({ page, catalog, ...(window ? { window } : {}) });

const text = (page: Page, section: number, component: string): unknown =>
  (page.sections[section] as SurfaceSection).components.find((c) => c.id === component)?.props
    ?.text;

function committed(r: PageApplyResult): PageCommit {
  if (r.status !== "applied") throw new Error(`expected a commit, got ${JSON.stringify(r)}`);
  // The ops as committed give the new draft from the old one, exactly.
  expect(applyPatch(r.commit.before, r.commit.ops)).toEqual(r.commit.page);
  return r.commit;
}

const setText = (section: number, index: number, value: string): PatchOp => ({
  op: "replace",
  path: `/sections/${section}/components/${index}/props/text`,
  value,
});

/** Removes heading `index` (components index `index + 1`) from section `section`'s root and list. */
const removeHeading = (section: number, index: number): PatchOp[] => [
  { op: "remove", path: `/sections/${section}/components/0/children/${index}` },
  { op: "remove", path: `/sections/${section}/components/${index + 1}` },
];

describe("PageSequencer: current patches", () => {
  it("commits a patch on the current rev and says what it applied", () => {
    const s = sequencer();
    expect(s.rev).toBe(7);
    const commit = committed(
      s.apply({
        rev: 7,
        ops: [setText(0, 1, "Hello")],
        actor: ADA,
        clientId: "tab1",
        batchId: "tab1:s1:1",
      }),
    );
    expect(commit).toMatchObject({
      rev: 8,
      actor: ADA,
      rebased: false,
      clientId: "tab1",
      batchId: "tab1:s1:1",
    });
    expect(text(s.page, 0, "h0")).toBe("Hello");
    expect(s.rev).toBe(8);
    expectFrames([pagePatchedFrame(12, commit) as LiveFrame]);
  });

  it("commits the ops after repairs", () => {
    const s = sequencer();
    const commit = committed(
      s.apply({
        rev: 7,
        ops: [
          {
            op: "add",
            path: "/sections/-",
            value: surface("sec_c00001", [
              { id: "root", component: "Stack", children: "t" as unknown as string[] },
              heading("t", "Hi"),
            ]),
          },
        ],
        actor: BOT,
      }),
    );
    expect(commit.repairs).toContain('root: children "t" made a list');
    expect((commit.ops[0].value as SurfaceSection).components[0]?.children).toEqual(["t"]);
  });

  it("refuses an invalid draft as patch_draft does, with the pointer", () => {
    const s = sequencer();
    const r = s.apply({
      rev: 7,
      ops: [{ op: "replace", path: "/sections/0/components/1/component", value: "Nope" }],
      actor: BOT,
    });
    expect(r).toMatchObject({ status: "rejected", code: "invalid_surface" });
    if (r.status === "rejected")
      expect(r.issues[0]?.pointer).toMatch(/^\/sections\/0\/components\/1/);
    expect(s.rev).toBe(7);
  });

  it("answers rev_unknown for a rev it never made and resync past its window", () => {
    const s = sequencer(twoSurfaces(), 2);
    expect(s.apply({ rev: 8, ops: [setText(0, 1, "x")], actor: ADA })).toMatchObject({
      code: "rev_unknown",
    });
    for (const v of ["a", "b", "c"])
      committed(s.apply({ rev: s.rev, ops: [setText(0, 1, v)], actor: ADA }));
    expect(s.apply({ rev: 7, ops: [setText(0, 2, "x")], actor: BOB })).toMatchObject({
      status: "rejected",
      code: "resync",
    });
    committed(s.apply({ rev: 8, ops: [setText(0, 2, "x")], actor: BOB }));
  });
});

describe("PageSequencer: stale patches (§4)", () => {
  it("rebases an edit by component id over a removal before it", () => {
    const s = sequencer();
    committed(s.apply({ rev: 7, ops: removeHeading(0, 0), actor: ADA }));
    // Bob still sees h2 at components index 3.
    const commit = committed(s.apply({ rev: 7, ops: [setText(0, 3, "Bob's")], actor: BOB }));
    expect(commit.rebased).toBe(true);
    expect(commit.ops).toEqual([setText(0, 2, "Bob's")]);
    expect(text(s.page, 0, "h2")).toBe("Bob's");
  });

  it("commutes edits on different components, whichever lands first", () => {
    const run = (first: "ada" | "bob") => {
      const s = sequencer();
      const ada = () =>
        s.apply({ rev: 7, ops: [...removeHeading(0, 0), setText(1, 2, "Ada's")], actor: ADA });
      const bob = () =>
        s.apply({
          rev: 7,
          ops: [
            setText(0, 3, "Bob's"),
            {
              op: "move",
              from: "/sections/1/components/0/children/1",
              path: "/sections/1/components/0/children/0",
            },
          ],
          actor: BOB,
        });
      if (first === "ada") [ada(), bob()].forEach(committed);
      else [bob(), ada()].forEach(committed);
      return s.page;
    };
    expect(run("ada")).toEqual(run("bob"));
    const page = run("ada");
    expect(text(page, 0, "h2")).toBe("Bob's");
    expect(text(page, 1, "h1")).toBe("Ada's");
    expect((page.sections[1] as SurfaceSection).components[0]?.children).toEqual(["h1", "h0"]);
  });

  it("resolves two writes to one property last writer wins", () => {
    const s = sequencer();
    committed(s.apply({ rev: 7, ops: [setText(0, 2, "Ada's")], actor: ADA }));
    committed(s.apply({ rev: 7, ops: [setText(0, 2, "Bob's")], actor: BOB }));
    expect(text(s.page, 0, "h1")).toBe("Bob's");
  });

  it("inserts a stale add before the element it was written before", () => {
    const s = sequencer();
    committed(s.apply({ rev: 7, ops: removeHeading(0, 0), actor: ADA }));
    committed(
      s.apply({
        rev: 7,
        ops: [
          { op: "add", path: "/sections/0/components/-", value: heading("new", "New") },
          { op: "add", path: "/sections/0/components/0/children/2", value: "new" },
        ],
        actor: BOT,
      }),
    );
    expect((s.page.sections[0] as SurfaceSection).components[0]?.children).toEqual([
      "h1",
      "new",
      "h2",
    ]);
  });

  it("follows a moved section for an op on the section itself", () => {
    const s = sequencer();
    committed(
      s.apply({
        rev: 7,
        ops: [{ op: "move", from: "/sections/1", path: "/sections/0" }],
        actor: ADA,
      }),
    );
    const commit = committed(
      s.apply({ rev: 7, ops: [{ op: "remove", path: "/sections/0" }], actor: BOB }),
    );
    expect(commit.ops).toEqual([{ op: "remove", path: "/sections/1" }]);
    expect(s.page.sections.map((x) => x.id)).toEqual(["sec_b00001"]);
  });
});

describe("PageSequencer: structure wins (§4)", () => {
  it("rejects an edit inside a section removed since the writer's rev, with the writer's pointer", () => {
    const s = sequencer();
    committed(s.apply({ rev: 7, ops: [{ op: "remove", path: "/sections/0" }], actor: ADA }));
    const r = s.apply({ rev: 7, ops: [setText(1, 1, "fine"), setText(0, 1, "lost")], actor: BOB });
    expect(r).toEqual({
      status: "rejected",
      code: "structure_changed",
      issues: [{ code: "removed", pointer: "/sections/0/components/1/props/text" }],
      messages: [expect.stringContaining("/sections/0/components/1/props/text")],
    });
    // All or nothing: Bob's other op did not land either.
    expect(text(s.page, 0, "h0")).toBe("B0");
  });

  it("rejects an edit inside a section moved since, and keeps edits elsewhere", () => {
    const s = sequencer(
      pageOf([
        stack("sec_a00001", ["A0"]),
        stack("sec_b00001", ["B0"]),
        stack("sec_c00001", ["C0"]),
      ]),
    );
    committed(
      s.apply({
        rev: 7,
        ops: [{ op: "move", from: "/sections/2", path: "/sections/0" }],
        actor: ADA,
      }),
    );
    expect(s.apply({ rev: 7, ops: [setText(2, 1, "x")], actor: BOB })).toMatchObject({
      code: "structure_changed",
      issues: [{ code: "moved", pointer: "/sections/2/components/1/props/text" }],
    });
    const commit = committed(s.apply({ rev: 7, ops: [setText(1, 1, "B!")], actor: BOB }));
    expect(commit.ops).toEqual([setText(2, 1, "B!")]);
  });

  it("rejects an edit to a component removed since, or under a parent moved since", () => {
    const nested = pageOf([
      surface("sec_a00001", [
        { id: "root", component: "Stack", children: ["g", "k"] },
        { id: "g", component: "Stack", children: ["x"] },
        heading("x", "X"),
        { id: "k", component: "Stack", children: [] },
      ]),
    ]);
    const s = sequencer(nested);
    // Ada moves g (and x with it) under k.
    committed(
      s.apply({
        rev: 7,
        ops: [
          { op: "remove", path: "/sections/0/components/0/children/0" },
          { op: "add", path: "/sections/0/components/3/children/-", value: "g" },
        ],
        actor: ADA,
      }),
    );
    expect(s.apply({ rev: 7, ops: [setText(0, 2, "x!")], actor: BOB })).toMatchObject({
      code: "structure_changed",
      issues: [{ code: "moved", pointer: "/sections/0/components/2/props/text" }],
    });
    // g itself moved: an edit of its own props follows it.
    committed(
      s.apply({
        rev: 7,
        ops: [{ op: "add", path: "/sections/0/components/1/props", value: { gap: "m" } }],
        actor: BOB,
      }),
    );
    // Once Bob has seen the move, his edit lands.
    committed(s.apply({ rev: s.rev, ops: [setText(0, 2, "x!")], actor: BOB }));
    expect(text(s.page, 0, "x")).toBe("x!");
  });
});

describe("pageChangeOf on the sequencer's commits", () => {
  it("reads a committed restructure from the commit's drafts", () => {
    const s = sequencer();
    const commit = committed(
      s.apply({ rev: 7, ops: [{ op: "remove", path: "/sections/0" }], actor: BOT }),
    );
    expect(sectionChanges(commit.before.sections, commit.page.sections).removed).toEqual([
      "sec_a00001",
    ]);
    const change = pageChangeOf(commit.before.sections, commit.page.sections, {
      touchedByOthers: ["sec_a00001"],
    });
    expect(isRestructure(change)).toBe(true);
    const edit = committed(s.apply({ rev: s.rev, ops: [setText(0, 1, "x")], actor: BOT }));
    expect(pageChangeOf(edit.before.sections, edit.page.sections, { touchedByOthers: [] })).toEqual(
      {
        removedOrMoved: [],
        touchedByOthers: [],
        replaced: 1,
        sections: 1,
      },
    );
  });
});

describe("§11a gates 1 and 4 on pages", () => {
  it("converges 3 people and 1 agent and answers every batch over a few seeds", () => {
    for (let seed = 1; seed <= 8; seed++) {
      const report = runPageGate({ seed });
      expect(report.failures).toEqual([]);
      expect(report.stats.rebased).toBeGreaterThan(0);
    }
  });
});

describe("PageSequencer: a room's own numbering (C4b)", () => {
  it("commits at the room's versions and reads a rev between two commits as the earlier one", () => {
    const s = sequencer();
    committed(s.apply({ rev: 7, ops: removeHeading(0, 0), actor: ADA, version: 12 }));
    expect(s.rev).toBe(12);
    // A writer who saw the draft at 10 saw it as 7 left it: its index is rebased by id.
    const commit = committed(
      s.apply({ rev: 10, ops: [setText(0, 2, "A1 by Bob")], actor: BOB, version: 15 }),
    );
    expect(commit).toMatchObject({ rev: 15, rebased: true });
    expect(text(s.page, 0, "h1")).toBe("A1 by Bob");
    // At 12 or later the draft is the current one: nothing to rebase.
    expect(
      committed(s.apply({ rev: 14, ops: [setText(0, 1, "Now")], actor: ADA, version: 16 })),
    ).toMatchObject({ rebased: true });
    expect(
      committed(s.apply({ rev: 16, ops: [setText(0, 1, "Later")], actor: ADA, version: 20 })),
    ).toMatchObject({ rebased: false });
    expect(s.apply({ rev: 21, ops: [setText(0, 1, "x")], actor: ADA })).toMatchObject({
      code: "rev_unknown",
    });
    expect(s.apply({ rev: 20, ops: [setText(0, 1, "x")], actor: ADA, version: 20 })).toMatchObject({
      code: "rev_unknown",
    });
  });

  it("plans without committing, commits only on the draft it planned on", () => {
    const s = sequencer();
    const planned = s.plan({ rev: 7, ops: [setText(0, 1, "Planned")], actor: ADA });
    if (planned.status !== "planned") throw new Error("expected a plan");
    expect(s.rev).toBe(7);
    expect(text(s.page, 0, "h0")).toBe("A0");
    const other = s.plan({ rev: 7, ops: [setText(1, 1, "Other")], actor: BOB });
    if (other.status !== "planned") throw new Error("expected a plan");
    // The room normalizes the planned draft (its writer's dry run) and keeps that one.
    const kept = { ...planned.commit.page, title: "Normalized" };
    expect(s.commit(planned.commit, kept)).toMatchObject({ status: "applied", commit: { rev: 8 } });
    expect(s.page).toBe(kept);
    expect(s.commit(other.commit)).toMatchObject({ status: "rejected", code: "resync" });
  });

  it("records a change made elsewhere as a commit later patches rebase over", () => {
    const s = sequencer();
    const page = structuredClone(s.page);
    (page.sections as SurfaceSection[]).reverse();
    s.record(page, 9);
    expect(() => s.record(page, 9)).toThrow(RangeError);
    const commit = committed(
      s.apply({ rev: 7, ops: [setText(1, 1, "B0 moved")], actor: BOB, version: 10 }),
    );
    expect(commit).toMatchObject({ rebased: true });
    expect(text(s.page, 0, "h0")).toBe("B0 moved");
    // Structure wins: the section that moved takes edits inside it no more.
    expect(s.rebase({ rev: 7, ops: [setText(0, 1, "x")] })).toMatchObject({
      code: "structure_changed",
      issues: [{ pointer: "/sections/0/components/1/props/text" }],
    });
    expect(s.rebase({ rev: 9, ops: [setText(1, 1, "x")] })).toEqual([setText(1, 1, "x")]);
  });
});
