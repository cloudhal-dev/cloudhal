/**
 * RFC-0058 E9 without a screen: the run review's choices for pages (`lib/run-review-pages.ts`):
 * parts from `proposalMarks`, stale parts and kept Forms never ticked, the one decision per
 * proposal (`accept {components}` naming the ticked parts, or `reject`), a grown proposal's new
 * parts ticked, and which parts add or change a Form.
 */
import type { Page } from "@cloudhal/core-contracts";
import { describe, expect, it } from "vitest";
import type { PageComponent } from "../src/lib/api.ts";
import type { ProposalMark } from "../src/lib/page-proposal-marks.ts";
import {
  choosePageAll,
  choosePageOne,
  chosenParts,
  formParts,
  mergePageChoice,
  pageCountOf,
  pageDecisionOf,
  pageSignature,
  reviewParts,
} from "../src/lib/run-review-pages.ts";

const mark = (id: string, change: ProposalMark["change"] = "changed"): ProposalMark => ({
  proposalId: "pp_1",
  id,
  kind: id.startsWith("p:") ? "page" : id.startsWith("s:") ? "section" : "component",
  change,
});

const MARKS = [
  mark("p:title"),
  mark("s:sec_hero"),
  mark("c:sec_form/f1"),
  mark("c:sec_srf/h1", "stale"),
];

describe("the run review's choices for pages", () => {
  it("blocks stale parts and, for someone without forms:write, a Form's parts", () => {
    const parts = reviewParts(MARKS, new Set(["c:sec_form/f1"]));
    expect(parts.map((p) => p.blocked)).toEqual([undefined, undefined, "forms", "stale"]);
    // Without kept Forms only the stale part is blocked.
    expect(reviewParts(MARKS).map((p) => p.blocked)).toEqual([
      undefined,
      undefined,
      undefined,
      "stale",
    ]);
  });

  it("ticks every tickable part at first, and keeps the person's choice across reads", () => {
    const parts = reviewParts(MARKS, new Set(["c:sec_form/f1"]));
    const first = mergePageChoice(undefined, parts);
    expect([...first.ticked]).toEqual(["p:title", "s:sec_hero"]);
    expect(first.seen.size).toBe(4);
    const unticked = choosePageOne(first, parts[0] as (typeof parts)[0], false);
    // The same read again changes nothing.
    expect(mergePageChoice(unticked, parts)).toBe(unticked);
    // The branch grew: its new part comes in ticked, the unticked one stays unticked.
    const grown = reviewParts([...MARKS, mark("c:sec_srf/t2", "added")]);
    const merged = mergePageChoice(unticked, grown);
    expect([...merged.ticked].sort()).toEqual(["c:sec_srf/t2", "s:sec_hero"]);
  });

  it("never ticks a blocked part, one by one or all at once", () => {
    const parts = reviewParts(MARKS, new Set(["c:sec_form/f1"]));
    const kept = parts[2] as (typeof parts)[0];
    expect(choosePageOne(undefined, kept, true).ticked.size).toBe(0);
    expect([...choosePageAll(undefined, parts, true).ticked]).toEqual(["p:title", "s:sec_hero"]);
    expect(choosePageAll(undefined, parts, false).ticked.size).toBe(0);
  });

  it("decides once: all ticked names every tickable part, some names those, none rejects", () => {
    const parts = reviewParts(MARKS, new Set(["c:sec_form/f1"]));
    const all = mergePageChoice(undefined, parts);
    expect(pageDecisionOf(parts, all)).toEqual({
      kind: "accept",
      components: ["p:title", "s:sec_hero"],
    });
    const some = choosePageOne(all, parts[0] as (typeof parts)[0], false);
    expect(pageDecisionOf(parts, some)).toEqual({ kind: "accept", components: ["s:sec_hero"] });
    expect(pageDecisionOf(parts, choosePageAll(all, parts, false))).toEqual({ kind: "reject" });
    expect(pageDecisionOf(parts, undefined)).toEqual({ kind: "reject" });
    expect(pageCountOf(parts, some)).toEqual({ ticked: 1, total: 2 });
    expect(chosenParts(parts, some)).toEqual(["s:sec_hero"]);
  });

  it("a proposal that grew answers another signature", () => {
    const one: PageComponent = { id: "p:title", kind: "page", field: "title", ops: 1 };
    expect(pageSignature({ components: [one] })).toBe("p:title:1");
    expect(pageSignature({ components: [{ ...one, ops: 2 }] })).not.toBe(
      pageSignature({ components: [one] }),
    );
  });
});

describe("which parts add or change a Form", () => {
  const form = (label: string) => ({
    id: "sec_form",
    kind: "surface",
    components: [
      { id: "root", component: "Stack", children: ["f1"] },
      { id: "f1", component: "Form", props: { purpose: "contact" }, children: ["email"] },
      { id: "email", component: "TextField", props: { name: "email", label, kind: "email" } },
      { id: "note", component: "Text", props: { text: "Hello" } },
    ],
  });
  const page = (sections: unknown[]) =>
    ({ id: "page_1", siteId: "site_1", rev: 2, title: "Contact", sections }) as unknown as Page;
  const components: PageComponent[] = [
    { id: "p:title", kind: "page", field: "title", ops: 1 },
    {
      id: "c:sec_form/email",
      kind: "component",
      sectionId: "sec_form",
      componentId: "email",
      ops: 1,
    },
    {
      id: "c:sec_form/note",
      kind: "component",
      sectionId: "sec_form",
      componentId: "note",
      ops: 1,
    },
    { id: "s:sec_form", kind: "section", sectionId: "sec_form", ops: 1 },
    { id: "p:sections", kind: "page", field: "sections", ops: 1 },
  ];

  it("names a field the Form holds and its section, not a part outside the Form", () => {
    const parts = formParts(components, page([form("Email")]), page([form("Your email")]));
    expect([...parts].sort()).toEqual(["c:sec_form/email", "s:sec_form"]);
  });

  it("names the section list when the Form's section is new", () => {
    const parts = formParts(components, page([]), page([form("Email")]));
    expect(parts.has("p:sections")).toBe(true);
    expect(parts.has("p:title")).toBe(false);
  });

  it("names nothing when no Form changes, or when one is taken away", () => {
    expect(formParts(components, page([form("Email")]), page([form("Email")])).size).toBe(0);
    expect(formParts(components, page([form("Email")]), page([])).size).toBe(0);
    expect(formParts(components, undefined, page([form("Email")])).size).toBe(0);
  });
});
