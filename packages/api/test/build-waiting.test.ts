/**
 * RFC-0054 §5: Build chat's `WAITING` matches the start of four check messages to hold a step for
 * a later one. Rewording a message must keep its prefix; this pins them against the real checks.
 * Refusals only a person can fix are shown to the person, never sent back to the model.
 */
import { InvariantError } from "@cloudhal/core-ts";
import { checkSurface, createCatalog, needsPerson } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import { stepRefusal } from "../src/build-refusals.ts";
import { WAITING } from "../src/build-round.ts";

const catalog = createCatalog({ name: "blog", major: 1 });
const messages = (components: unknown[]) =>
  checkSurface(
    { id: "sec_waiting001", kind: "surface", catalog: "blog@1", components } as never,
    catalog,
  ).issues.map((i) => i.message);

describe("WAITING's prefixes (RFC-0054 §5)", () => {
  it("match the messages a later step can resolve", () => {
    const waiting = [
      // no root yet
      ...messages([{ id: "t", component: "Text", props: { text: "Hi" } }]),
      // a child added in a later step
      ...messages([{ id: "root", component: "Stack", children: ["later"] }]),
      // a carousel with its first slide only
      ...messages([
        {
          id: "root",
          component: "Carousel",
          props: { label: "Stories", variant: "rail" },
          children: ["s1"],
        },
        { id: "s1", component: "Text", props: { text: "One" } },
      ]),
      // a marquee with its first items only
      ...messages([
        { id: "root", component: "Marquee", children: ["m1"] },
        { id: "m1", component: "Text", props: { text: "One" } },
      ]),
    ].filter((m) => WAITING.test(m));
    expect(waiting.map((m) => m.slice(0, 24))).toEqual(
      expect.arrayContaining([
        'one component has id "ro',
        'no component "later" in ',
        "a rail carousel needs at",
        "at least 3 children to s",
      ]),
    );
  });
});

describe("refusals a person fixes (RFC-0054 §5)", () => {
  it("are marked, listed once per code, and kept out of the retry", () => {
    const finding = {
      path: "/sections/0/components/1/component",
      name: "Marquee",
      message: '"Marquee" arrived in catalog 1.1; this site\'s renderer draws catalog 1.0',
      alternatives: ["Row"],
      needsPerson: needsPerson("catalog_unsupported"),
    };
    const r = stepRefusal(
      new InvariantError("catalog_unsupported", "refused", {
        issues: [finding, { ...finding, path: "/sections/0/components/2/component" }],
      }),
    );
    expect(r.checked).toBe(true);
    expect(r.needsPerson).toEqual([
      { code: "catalog_unsupported", action: "deploy the current site Worker (cloudhal deploy)" },
    ]);
    expect(r.issues.every((i) => i.person)).toBe(true);
  });
});
