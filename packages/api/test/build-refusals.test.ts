/**
 * RFC-0051 §3 in Build chat: a step the store's catalog rules refuse (`unknown_component`,
 * `catalog_unsupported`, `invalid_props`) reaches the model as lines naming what fits, the page is
 * not read again (nothing was written), and the next round can use a name the site knows.
 */
import type { Page } from "@cloudhal/core-contracts";
import { InvariantError } from "@cloudhal/core-ts";
import { createCatalog, SurfacePatchError } from "@cloudhal/core-ts/surfaces";
import { describe, expect, it } from "vitest";
import type { AiRunRequest, AiTransport } from "../src/ai/client.ts";
import { stepRefusal } from "../src/build-refusals.ts";
import { type BuildTurnEvent, runBuildTurn } from "../src/build-turn.ts";

const catalog = createCatalog({ name: "blog", major: 1 });
const blank: Page = {
  schemaVersion: 1,
  id: "page_refusal0001",
  siteId: "site_refusal1",
  path: "/x",
  title: "X",
  locale: "en",
  status: "draft",
  sections: [],
  rev: 0,
  createdAt: "2026-12-05T00:00:00.000Z",
  updatedAt: "2026-12-05T00:00:00.000Z",
};
const step = (type: string) =>
  JSON.stringify({
    ops: [
      {
        op: "add",
        path: "/sections/-",
        value: { id: "sec_refused0001", kind: "component", type, props: {} },
      },
    ],
  });

function scripted(rounds: string[][]): AiTransport & { requests: AiRunRequest[] } {
  const requests: AiRunRequest[] = [];
  return {
    kind: "binding",
    requests,
    async *stream(r) {
      requests.push(r);
      yield {
        type: "text",
        text: `${(rounds[requests.length - 1] ?? ['{"done":true}']).join("\n")}\n`,
      };
      yield { type: "usage", inputTokens: 10, outputTokens: 10 };
    },
    models: async () => [],
  };
}

describe("Build chat and the catalog refusals", () => {
  it("tells the model the nearest names and does not read the page again", async () => {
    let page = structuredClone(blank);
    let loads = 0;
    const events: BuildTurnEvent[] = [];
    const transport = scripted([[step("pricing-table"), '{"done":true}'], ['{"done":true}']]);
    await runBuildTurn("A pricing table", {
      transport,
      model: "m",
      catalog,
      siteId: page.siteId,
      pageId: page.id,
      actor: { kind: "system", id: "sys_refusal001" },
      load: async () => {
        loads++;
        return page;
      },
      // The store's checkCatalog, as the admin Worker's writer refuses a fresh unknown name.
      write: async (next) => {
        const fresh = next.sections.find(
          (s) => s.kind === "component" && s.type === "pricing-table",
        );
        if (fresh)
          throw new InvariantError("unknown_component", "refused", {
            siteId: page.siteId,
            issues: [
              {
                path: "/sections/0/type",
                name: "pricing-table",
                message: '"pricing-table" is not a block type this site knows',
                alternatives: ["callout", "faq"],
              },
            ],
          });
        page = { ...next, rev: page.rev + 1 };
        return page;
      },
      snapshot: async () => undefined,
      emit: (e) => events.push(e),
    });
    expect(events).toContainEqual({
      type: "step",
      ok: false,
      issues: [
        '/sections/0/type "pricing-table" is not a block type this site knows; use one of: callout, faq',
      ],
    });
    expect(loads).toBe(1); // the turn's own first read, none after the refusal
    const ask = String(transport.requests[1]?.messages.at(-1)?.content);
    expect(ask).toContain("use one of: callout, faq");
  });

  it("reads the store's props refusals and patchPage's issues the same way", () => {
    const props = stepRefusal(
      new InvariantError("invalid_props", "section sec_a (callout): tone", {
        sectionId: "sec_a",
        type: "callout",
        issues: [{ path: "tone", message: "must be one of", allowedValues: ["info", "warn"] }],
      }),
    );
    expect(props).toEqual({
      checked: true,
      needsPerson: [],
      issues: [{ path: "sec_a props/tone", message: "must be one of; allowed values: info, warn" }],
    });
    const patch = stepRefusal(
      new SurfacePatchError([
        {
          code: "VALIDATION_FAILED",
          path: "/sections/0/components/0/component",
          message: '"Hologram" is not in the catalog (blog@1). Closest: Heading',
          alternatives: ["Heading"],
        },
      ]),
    );
    expect(patch.issues[0]?.message).not.toContain("use one of");
    expect(stepRefusal(new Error("page changed")).checked).toBe(false);
  });
});
