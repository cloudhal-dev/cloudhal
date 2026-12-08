import type { Page, SurfaceSection } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import { pageDiff } from "../src/live/index.ts";
import { applyPatch } from "../src/surfaces.ts";

type Component = SurfaceSection["components"][number];

const heading = (id: string, text: string): Component => ({
  id,
  component: "Heading",
  props: { text, level: 2 },
});
const surface = (id: string, components: Component[]): SurfaceSection =>
  ({ id, kind: "surface", catalog: "blog@1", components }) as SurfaceSection;
const stack = (id: string, texts: string[]): SurfaceSection =>
  surface(id, [
    { id: "root", component: "Stack", children: texts.map((_, i) => `h${i}`) },
    ...texts.map((t, i) => heading(`h${i}`, t)),
  ]);
const pageOf = (sections: SurfaceSection[], extra: Partial<Page> = {}): Page =>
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
    ...extra,
  }) as unknown as Page;

describe("pageDiff (C4b)", () => {
  it("writes nothing for the same draft and ignores what the store keeps", () => {
    const base = pageOf([stack("sec_a00001", ["A0"])]);
    expect(pageDiff(base, { ...base, rev: 9, updatedAt: "2026-12-01T00:00:00.000Z" })).toEqual({
      ops: [],
      others: [],
    });
  });

  it("writes a changed prop by its component's index, and the title and SEO", () => {
    const base = pageOf([stack("sec_a00001", ["A0", "A1"]), stack("sec_b00001", ["B0"])]);
    const next = structuredClone(base);
    ((next.sections[0] as SurfaceSection).components[2] as Component).props = {
      text: "A1!",
      level: 2,
    };
    next.title = "Home, again";
    (next as Page & { seo?: unknown }).seo = { description: "New" };
    const { ops, others } = pageDiff(base, next);
    expect(others).toEqual([]);
    expect(ops).toEqual([
      { op: "replace", path: "/title", value: "Home, again" },
      { op: "replace", path: "/sections/0/components/2/props/text", value: "A1!" },
      { op: "add", path: "/seo", value: { description: "New" } },
    ]);
    expect(applyPatch(base, ops)).toEqual(next);
  });

  it("removes, adds and moves sections and components by id", () => {
    const base = pageOf([
      stack("sec_a00001", ["A0", "A1"]),
      stack("sec_b00001", ["B0"]),
      stack("sec_c00001", ["C0"]),
    ]);
    const next = pageOf([
      stack("sec_c00001", ["C0"]),
      stack("sec_d00001", ["D0"]),
      stack("sec_a00001", ["A1"]),
    ]);
    // A's second heading kept its id: h1 → only h0 goes, and the root's children change.
    const a = next.sections[2] as SurfaceSection;
    a.components = [{ id: "root", component: "Stack", children: ["h1"] }, heading("h1", "A1")];
    const { ops } = pageDiff(base, next);
    // A is kept and changed in place: its root's children, and h0 removed by id.
    expect(ops).toContainEqual({
      op: "replace",
      path: "/sections/2/components/0/children",
      value: ["h1"],
    });
    expect(ops).toContainEqual({ op: "remove", path: "/sections/2/components/1" });
    expect(ops.some((o) => o.path === "/sections/2" && o.op === "replace")).toBe(false);
    expect(applyPatch(base, ops)).toEqual(next);
    expect(ops).toContainEqual({ op: "remove", path: "/sections/1" });
    expect(ops).toContainEqual({ op: "move", from: "/sections/1", path: "/sections/0" });
  });

  it("names changes outside title, sections and SEO, and replaces a list without ids", () => {
    const base = pageOf([stack("sec_a00001", ["A0"])]);
    const next = pageOf([{ ...stack("sec_a00001", ["A0"]), id: "" } as SurfaceSection], {
      path: "/home",
    });
    const { ops, others } = pageDiff(base, next);
    expect(others).toEqual(["path"]);
    expect(ops).toEqual([{ op: "replace", path: "/sections", value: next.sections }]);
  });
});
