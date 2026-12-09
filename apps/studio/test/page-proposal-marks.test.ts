/** RFC-0058 C6b: a page proposal's parts read as added, changed, removed or no longer applying. */
import type { Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import type { PageComponent } from "../src/lib/api.ts";
import {
  listMarks,
  marksByComponent,
  marksOfSection,
  pageMarks,
  proposalMarks,
} from "../src/lib/page-proposal-marks.ts";

const page = (sections: unknown[]) =>
  ({ id: "page_1", title: "Home", sections }) as unknown as Page;
const surface = (id: string, ids: string[]) => ({
  id,
  kind: "surface",
  components: ids.map((c) => ({ id: c, component: "Text" })),
});
const CURRENT = page([{ id: "sec_a", kind: "hero" }, surface("sec_s", ["root", "old"])]);
const PROPOSED = page([surface("sec_s", ["root", "new"]), { id: "sec_b", kind: "hero" }]);

const components: PageComponent[] = [
  { id: "p:title", kind: "page", field: "title", ops: 1 },
  { id: "p:sections", kind: "page", field: "sections", ops: 1 },
  { id: "s:sec_a", kind: "section", sectionId: "sec_a", ops: 1 },
  { id: "s:sec_b", kind: "section", sectionId: "sec_b", ops: 1 },
  { id: "c:sec_s/new", kind: "component", sectionId: "sec_s", componentId: "new", ops: 1 },
  { id: "c:sec_s/old", kind: "component", sectionId: "sec_s", componentId: "old", ops: 1 },
  { id: "c:sec_s/root", kind: "component", sectionId: "sec_s", componentId: "root", ops: 2 },
];

describe("proposalMarks", () => {
  it("compares the page as stored with what accepting all of it makes", () => {
    const marks = proposalMarks({
      proposalId: "pp_1",
      components,
      current: CURRENT,
      preview: { components, stale: ["c:sec_s/root"], page: PROPOSED },
    });
    expect(Object.fromEntries(marks.map((m) => [m.id, m.change]))).toEqual({
      "p:title": "changed",
      "p:sections": "changed",
      "s:sec_a": "removed",
      "s:sec_b": "added",
      "c:sec_s/new": "added",
      "c:sec_s/old": "removed",
      "c:sec_s/root": "stale",
    });
    expect(marks.every((m) => m.proposalId === "pp_1")).toBe(true);
  });

  it("says proposed until the preview comes, and stale for what the list named", () => {
    const marks = proposalMarks({
      proposalId: "pp_1",
      components,
      current: CURRENT,
      preview: undefined,
      stale: ["s:sec_a"],
    });
    expect(marks.find((m) => m.id === "s:sec_a")?.change).toBe("stale");
    expect(marks.filter((m) => m.change === "proposed")).toHaveLength(components.length - 1);
  });

  it("marks every part stale when nothing of the proposal applies", () => {
    const marks = proposalMarks({
      proposalId: "pp_1",
      components,
      current: CURRENT,
      preview: undefined,
      problem: "the page changed",
    });
    expect(new Set(marks.map((m) => m.change))).toEqual(new Set(["stale"]));
  });

  it("splits the marks between the page card, the list, the sections and the outline rows", () => {
    const marks = proposalMarks({
      proposalId: "pp_1",
      components,
      current: CURRENT,
      preview: { components, stale: [], page: PROPOSED },
    });
    expect(pageMarks(marks).map((m) => m.id)).toEqual(["p:title"]);
    expect(listMarks(marks, new Set(["sec_a", "sec_s"])).map((m) => m.id)).toEqual([
      "p:sections",
      "s:sec_b",
    ]);
    expect(marksOfSection(marks, "sec_s").map((m) => m.id)).toEqual([
      "c:sec_s/new",
      "c:sec_s/old",
      "c:sec_s/root",
    ]);
    expect([...marksByComponent(marks).keys()]).toEqual(["new", "old", "root"]);
  });
});
