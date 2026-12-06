/**
 * RFC-0053 §6 on the REST side: publishing a reader Form, or approving someone's request to,
 * needs `forms:write` (Editors and up); an Author's publish carrying one is refused.
 */
import {
  type Approval,
  PolicyEngine,
  type Role,
  roleScopes,
  type ToolPolicy,
} from "@cloudhal/agent-runtime";
import type { Section, Site } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import type { Env } from "../src/context.ts";
import { assertFormsPublish } from "../src/form-publish.ts";
import { canDecide } from "../src/routes/approvals.ts";

const PUBLISH: ToolPolicy = {
  name: "publish",
  scopes: ["site:publish"],
  annotations: { readOnlyHint: false, destructiveHint: false },
  requiresApproval: true,
  own: "changeset",
};

const owner = { kind: "human" as const, id: "user_owner000001" };

const contact: Section = {
  id: "sec_contact0001",
  kind: "surface",
  catalog: "blog@1",
  components: [
    { id: "root", component: "Stack", children: ["f"] },
    {
      id: "f",
      component: "Form",
      props: {
        purpose: "contact",
        submitLabel: "Send message",
        successMessage: "Thanks, we answer within two days.",
        privacyHref: "/privacy",
      },
      children: ["email"],
    },
    { id: "email", component: "TextField", props: { label: "Email", name: "email" } },
  ],
} as Section;

async function siteWithForm() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
  });
  await store.init();
  const seeded = await seedStarterSite(store, { name: "Forms", slug: "forms" });
  const first = await store.createSnapshot(seeded.id, { actor: owner, reason: "publish" });
  await store.publish((await store.getSite(seeded.id)) as Site, first.id);
  await store.createPage(
    (await store.getSite(seeded.id)) as Site,
    {
      siteId: seeded.id,
      path: "/contact",
      title: "Contact",
      locale: seeded.defaultLocale,
      status: "published",
      sections: [contact],
    } as never,
  );
  const site = (await store.getSite(seeded.id)) as Site;
  const snapshot = await store.createSnapshot(site.id, { actor: owner, reason: "publish" });
  return { store, site: (await store.getSite(site.id)) as Site, snapshot };
}

describe("publishing a reader form (RFC-0053 §6)", () => {
  it("needs forms:write of the person publishing", async () => {
    const { store, site, snapshot } = await siteWithForm();
    const refused = await assertFormsPublish(store, site, roleScopes("author"), snapshot.id).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(HTTPException);
    expect((refused as HTTPException).status).toBe(403);
    const body = (await (refused as HTTPException).getResponse().json()) as { error: string };
    expect(body.error).toBe("missing_scope");
    await expect(
      assertFormsPublish(store, site, roleScopes("editor"), snapshot.id),
    ).resolves.toBeUndefined();
    // Without a snapshot: the current state against what is live.
    await expect(assertFormsPublish(store, site, roleScopes("author"))).rejects.toBeInstanceOf(
      HTTPException,
    );
  });

  it("needs forms:write of the person approving an agent's publish", async () => {
    const { store, site } = await siteWithForm();
    const request: Approval = {
      id: "appr_forms",
      siteId: site.id,
      tool: "publish",
      input: { siteId: site.id },
      actor: { kind: "agent", id: "agent_bot", name: "bot" },
      prompt: "Publish",
      stateHash: "0".repeat(64),
      status: "pending",
      createdAt: "2026-12-06T00:00:00.000Z",
      expiresAt: "2026-12-07T00:00:00.000Z",
    };
    const as = (role: Role): Context<Env> => {
      const values: Record<string, unknown> = {
        principal: {
          actor: { kind: "human", id: `user_${role}`, name: role },
          scopes: roleScopes(role),
          person: { id: `user_${role}`, userId: role, role },
        },
        staff: {},
        store,
        policy: () => new PolicyEngine([PUBLISH]),
        ownership: { personOf: async () => "user_author" },
      };
      return { get: (key: string) => values[key] } as unknown as Context<Env>;
    };
    expect(await canDecide(as("author"), request, "approve")).toMatchObject({
      ok: false,
      code: "missing_scope",
    });
    expect(await canDecide(as("editor"), request, "approve")).toEqual({ ok: true });
  });
});
