/**
 * RFC-0053 §6 (kept by RFC-0057 §6) over MCP: a write that adds or changes a reader Form needs
 * `forms:write`, and a publish carrying one waits for a person in every mode, `bypass` included.
 */
import { type AgentMode, ApprovalStore, AuditLog } from "@cloudhal/agent-runtime";
import type { Page, Section, Site } from "@cloudhal/core-contracts";
import { SiteGraphStore, seedStarterSite } from "@cloudhal/core-ts";
import { CATALOG_SUPPORTED } from "@cloudhal/core-ts/surfaces";
import { defaultFormSettings, type FormSettings } from "@cloudhal/forms";
import { MemoryBlobStore, migrate, migrations } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, it } from "vitest";
import { createCloudhalMcpServer } from "../src/server.ts";

const owner = { kind: "human" as const, id: "user_owner000001" };

const contact = (label = "Email"): Section =>
  ({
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
      {
        id: "email",
        component: "TextField",
        props: { label, name: "email", kind: "email", autocomplete: "email", required: true },
      },
    ],
  }) as Section;

async function setup(
  mode: AgentMode,
  scopes: string[],
  local = false,
  forms?: Partial<FormSettings>,
  notice = true,
) {
  const sql = await BetterSqlite3Driver.open(":memory:");
  await migrate(sql, migrations);
  const store = new SiteGraphStore({
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
  });
  const site = await seedStarterSite(store, { name: "Forms", slug: "forms" });
  const approvals = new ApprovalStore(sql);
  const server = createCloudhalMcpServer({
    store,
    audit: new AuditLog(sql),
    approvals,
    principal: {
      actor: { kind: "agent", id: "agent_forms00001", name: "bot" },
      scopes,
      mode,
      ...(local ? { local: true } : {}),
    },
    stateKey: "forms-gate-test-state-key-0123456789abcdef",
    ...(forms
      ? { forms: { settings: async (id: string) => ({ ...defaultFormSettings(id), ...forms }) } }
      : {}),
  } as Parameters<typeof createCloudhalMcpServer>[0]);
  const client = new Client({ name: "t", version: "1" }, { capabilities: {} });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  await client.connect(ct);
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await client.callTool({ name, arguments: args });
    return { ...r, text: (r.content as { text?: string }[])[0]?.text ?? "" };
  };
  // A person publishes the seed, then adds a contact page with a Form (Studio, `forms:write`).
  const first = await store.createSnapshot(site.id, { actor: owner, reason: "publish" });
  await store.publish((await store.getSite(site.id)) as Site, first.id);
  // RFC-0053 §7: the Form asks for an email, so its purpose needs the site's notice.
  if (notice) {
    const current = (await store.getSite(site.id)) as Site;
    await store.updateSite({
      ...current,
      forms: { notices: { contact: { version: 1, text: { en: "We answer and delete it." } } } },
    });
  }
  const { page } = await store.createPage(
    (await store.getSite(site.id)) as Site,
    {
      siteId: site.id,
      path: "/contact",
      title: "Contact",
      locale: site.defaultLocale,
      status: "published",
      sections: [contact()],
    } as never,
  );
  return { store, site, page, approvals, call };
}

describe("reader forms over MCP (RFC-0053 §6)", () => {
  it("a key without forms:write cannot add or change a Form, and may change the rest", async () => {
    const { site, page, call } = await setup("edits", [
      "site:read",
      "content:read",
      "content:write",
    ]);
    const changed = await call("update_page", {
      siteId: site.id,
      pageId: page.id,
      rev: page.rev,
      sections: [contact("Your email")],
    });
    expect(changed.isError).toBe(true);
    expect(changed.text).toMatch(/forms:write/);
    const retitled = await call("update_page", {
      siteId: site.id,
      pageId: page.id,
      rev: page.rev,
      title: "Write to us",
    });
    expect(retitled.isError, retitled.text).toBeFalsy();
  });

  it("a publish carrying a Form waits for a person even in bypass mode", async () => {
    const { site, call, approvals } = await setup("bypass", ["*"], true);
    const pending = await call("pending_changes", { siteId: site.id });
    expect(pending.isError, pending.text).toBeFalsy();
    expect(
      (pending.structuredContent as { approval: { verdict: string; reason: string } }).approval,
    ).toMatchObject({ verdict: "asks-a-person", reason: expect.stringMatching(/reader form/) });
    const published = await call("publish", { siteId: site.id });
    expect(published.text).toMatch(/^approval pending:/);
    expect(await approvals.list({ siteId: site.id, status: "pending" })).toHaveLength(1);
  });

  it("auto mode names the form as the reason it waits, before structure", async () => {
    const { site, call } = await setup("auto", ["*"]);
    const pending = await call("pending_changes", { siteId: site.id });
    expect(
      (pending.structuredContent as { approval: { autoCheck?: string } }).approval.autoCheck,
    ).toMatch(/reader form/);
  });

  it("refuses, rather than queues, a Form whose posts could go nowhere (RFC-0057 §6)", async () => {
    const off = await setup("bypass", ["*"], true, {});
    const pending = await off.call("pending_changes", { siteId: off.site.id });
    expect(
      (pending.structuredContent as { approval: { verdict: string; reason: string } }).approval,
    ).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/forms_off/) });
    const published = await off.call("publish", { siteId: off.site.id });
    expect(published.isError).toBe(true);
    expect(published.text).toMatch(/needs a person \(forms_off\).*turn on the site's forms/);
    expect(await off.approvals.list({ siteId: off.site.id, status: "pending" })).toHaveLength(0);

    const orphan = await setup("bypass", ["*"], true, { enabled: true });
    expect((await orphan.call("publish", { siteId: orphan.site.id })).text).toMatch(
      /forms_no_destination/,
    );

    const hook = {
      id: "dst_0123456789AB",
      provider: "webhook" as const,
      label: "Automation",
      forms: "all" as const,
      url: "https://hooks.example.net/forms",
    };
    const ready = await setup("bypass", ["*"], true, { enabled: true, destinations: [hook] });
    expect((await ready.call("publish", { siteId: ready.site.id })).text).toMatch(
      /^approval pending:/,
    );
  });

  it("refuses a Form asking for personal data while its purpose has no notice (RFC-0053 §7)", async () => {
    const bare = await setup("bypass", ["*"], true, undefined, false);
    const pending = await bare.call("pending_changes", { siteId: bare.site.id });
    expect(
      (pending.structuredContent as { approval: { verdict: string; reason: string } }).approval,
    ).toMatchObject({ verdict: "refused", reason: expect.stringMatching(/forms_notice_missing/) });
    const published = await bare.call("publish", { siteId: bare.site.id });
    expect(published.isError).toBe(true);
    expect(published.text).toMatch(/needs a person \(forms_notice_missing\).*\(contact\)/);
    expect(await bare.approvals.list({ siteId: bare.site.id, status: "pending" })).toHaveLength(0);
  });
});
