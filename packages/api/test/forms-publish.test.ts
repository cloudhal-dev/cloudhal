/**
 * RFC-0053 §6 on the REST side: publishing a reader Form, or approving someone's request to,
 * needs `forms:write` (Editors and up); an Author's publish carrying one is refused.
 */
import {
  type Approval,
  ApprovalStore,
  PolicyEngine,
  type Role,
  roleScopes,
  type ToolPolicy,
} from "@cloudhal/agent-runtime";
import type { Section, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { defaultFormSettings, type FormDestination, type FormSettings } from "@cloudhal/forms";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { describe, expect, it } from "vitest";
import { createApi } from "../src/app.ts";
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
type Json = Record<string, unknown>;

const HOOK = {
  id: "dst_0123456789AB",
  provider: "webhook",
  label: "Automation",
  url: "https://hooks.example.net/forms",
} as const satisfies Omit<FormDestination, "forms">;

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

async function siteWithForm(section: Section = contact) {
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
      sections: [section],
    } as never,
  );
  const site = (await store.getSite(seeded.id)) as Site;
  const snapshot = await store.createSnapshot(site.id, { actor: owner, reason: "publish" });
  return { sql, store, site: (await store.getSite(site.id)) as Site, snapshot };
}

describe("publishing a reader form (RFC-0053 §6)", () => {
  it("needs forms:write of the person publishing", async () => {
    const { store, site, snapshot } = await siteWithForm();
    const refused = await assertFormsPublish(store, site, {
      scopes: roleScopes("author"),
      snapshotId: snapshot.id,
    }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(HTTPException);
    expect((refused as HTTPException).status).toBe(403);
    const body = (await (refused as HTTPException).getResponse().json()) as { error: string };
    expect(body.error).toBe("missing_scope");
    await expect(
      assertFormsPublish(store, site, { scopes: roleScopes("editor"), snapshotId: snapshot.id }),
    ).resolves.toBeUndefined();
    // Without a snapshot: the current state against what is live.
    await expect(
      assertFormsPublish(store, site, { scopes: roleScopes("author") }),
    ).rejects.toBeInstanceOf(HTTPException);
  });

  it("is refused while the site's forms are off or no destination names the Form", async () => {
    const { store, site, snapshot } = await siteWithForm();
    const pageId = (await store.listPages(site.id)).find((p) => p.path === "/contact")?.id ?? "";
    const reader = (settings: Partial<FormSettings>) => ({
      settings: async () => ({ ...defaultFormSettings(site.id), ...settings }),
    });
    const refusal = (forms: ReturnType<typeof reader>) =>
      assertFormsPublish(store, site, {
        scopes: roleScopes("owner"),
        snapshotId: snapshot.id,
        forms,
      }).then(
        () => undefined,
        async (e: unknown) => {
          const res = (e as HTTPException).getResponse();
          return {
            status: res.status,
            ...((await res.json()) as { error: string; details: Json }),
          };
        },
      );
    expect(await refusal(reader({}))).toMatchObject({
      status: 409,
      error: "forms_off",
      details: { needsPerson: { code: "forms_off" } },
    });
    const elsewhere = {
      ...HOOK,
      forms: [{ nodeId: pageId, surfaceId: "other", componentId: "f" }],
    };
    expect(await refusal(reader({ enabled: true, destinations: [elsewhere] }))).toMatchObject({
      status: 409,
      error: "forms_no_destination",
      details: { forms: [{ nodeId: pageId, surfaceId: "sec_contact0001", componentId: "f" }] },
    });
    const named = {
      ...HOOK,
      forms: [{ nodeId: pageId, surfaceId: "sec_contact0001", componentId: "f" }],
    };
    expect(await refusal(reader({ enabled: true, destinations: [named] }))).toBeUndefined();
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

describe("a Form asking for personal data needs its purpose's notice (RFC-0053 §7)", () => {
  const personal = {
    ...contact,
    components: (contact as SurfaceSection).components.map((c) =>
      c.id === "email" ? { ...c, props: { ...c.props, kind: "email" } } : c,
    ),
  } as Section;

  it("is refused without the notice, and goes through once the site has one", async () => {
    const { store, site, snapshot } = await siteWithForm(personal);
    const refusal = await assertFormsPublish(store, site, {
      scopes: roleScopes("owner"),
      snapshotId: snapshot.id,
    }).then(
      () => undefined,
      async (e: unknown) => {
        const res = (e as HTTPException).getResponse();
        return { status: res.status, ...((await res.json()) as { error: string; details: Json }) };
      },
    );
    expect(refusal).toMatchObject({
      status: 409,
      error: "forms_notice_missing",
      details: { needsPerson: { code: "forms_notice_missing" }, purposes: ["contact"] },
    });
    // the notice goes live with the next snapshot: the current state carries it
    const noticed = await store.updateSite({
      ...site,
      forms: { notices: { contact: { version: 1, text: { en: "We answer and delete it." } } } },
    });
    await expect(
      assertFormsPublish(store, noticed, { scopes: roleScopes("owner") }),
    ).resolves.toBeUndefined();
    // the snapshot taken before the notice still lacks it
    await expect(
      assertFormsPublish(store, noticed, {
        scopes: roleScopes("owner"),
        snapshotId: snapshot.id,
      }),
    ).rejects.toBeInstanceOf(HTTPException);
  });
});

describe("what a Form collects (RFC-0053 §6, P7f-3)", () => {
  const EMAIL = { name: "email", component: "TextField", required: false };

  it("is listed for the publish dialog and on a pending publish request", async () => {
    const { sql, store, site, snapshot } = await siteWithForm();
    const pageId = (await store.listPages(site.id)).find((p) => p.path === "/contact")?.id;
    const approvals = new ApprovalStore(sql);
    const app = createApi({
      store,
      resolveActor: async () => owner,
      mcp: { stateKey: "forms-collect-state-key-0123456789abcdef", approvals },
    });
    const collects = {
      nodeId: pageId,
      nodeKind: "page",
      ref: "sec_contact0001:f",
      purpose: "contact",
      fields: [EMAIL],
    };
    const pending = await app.request(`/api/sites/${site.id}/pending/forms`);
    expect(pending.status).toBe(200);
    expect(await pending.json()).toEqual({ forms: [collects] });
    // a snapshot's publish (the Snapshots page)
    const ofSnapshot = await app.request(
      `/api/sites/${site.id}/pending/forms?snapshotId=${snapshot.id}`,
    );
    expect(await ofSnapshot.json()).toEqual({ forms: [collects] });

    const ask = (tool: string, argsHash: string) =>
      approvals.request({
        siteId: site.id,
        tool,
        argsHash,
        input: { siteId: site.id },
        actor: { kind: "agent", id: "agent_bot", name: "bot" },
        prompt: "Publish?",
        stateHash: "s",
      });
    const publish = await ask("publish", "a");
    const other = await ask("create_snapshot", "b");
    const { items } = (await (
      await app.request(`/api/sites/${site.id}/approvals?status=pending`)
    ).json()) as { items: { id: string; forms?: unknown }[] };
    expect(items.find((a) => a.id === publish.id)?.forms).toEqual([collects]);
    expect(items.find((a) => a.id === other.id)).not.toHaveProperty("forms");
  });

  it("is empty when nothing a publish carries holds a Form", async () => {
    const { store, site } = await siteWithForm();
    const snapshot = await store.createSnapshot(site.id, { actor: owner, reason: "publish" });
    await store.publish(site, snapshot.id);
    const app = createApi({ store, resolveActor: async () => owner });
    const res = await app.request(`/api/sites/${site.id}/pending/forms`);
    expect(await res.json()).toEqual({ forms: [] });
    expect((await app.request("/api/sites/site_missing000001/pending/forms")).status).toBe(404);
    const unknown = `/api/sites/${site.id}/pending/forms?snapshotId=snap_missing000001`;
    expect((await app.request(unknown)).status).toBe(404);
  });
});
