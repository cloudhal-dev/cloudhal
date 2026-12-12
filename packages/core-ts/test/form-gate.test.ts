/**
 * RFC-0053 §6 (kept by RFC-0057 §6): a Form's signature, the write rule (`forms:write`, through
 * `withoutFormWrites`) and the Forms a publish would add or change.
 */
import type { Page, Section, Site, SurfaceSection } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import { InvariantError } from "../src/errors.ts";
import { formRefOf, pendingFormChanges, snapshotFormChanges } from "../src/form-changes.ts";
import { seedStarterSite } from "../src/seed.ts";
import { withoutFormWrites } from "../src/store/form-writes.ts";
import { SiteGraphStore } from "../src/store.ts";
import { CATALOG_SUPPORTED, changedForms, nodeForms, surfaceForms } from "../src/surfaces.ts";

const FORM = {
  purpose: "contact",
  submitLabel: "Send message",
  successMessage: "Thanks, we answer within two days.",
  privacyHref: "/privacy",
};

const contact = (label = "Email", extra: object = {}): SurfaceSection =>
  ({
    id: "sec_contact0001",
    kind: "surface",
    catalog: "blog@1",
    components: [
      { id: "root", component: "Stack", children: ["intro", "f"] },
      { id: "intro", component: "Text", props: { text: "Write to us." } },
      { id: "f", component: "Form", props: { ...FORM, ...extra }, children: ["box", "msg"] },
      { id: "box", component: "Fieldset", props: { label: "You" }, children: ["email"] },
      {
        id: "email",
        component: "TextField",
        props: { label, name: "email", kind: "email", autocomplete: "email", required: true },
      },
      { id: "msg", component: "TextArea", props: { label: "Message", name: "message" } },
    ],
  }) as SurfaceSection;

describe("a Form's signature", () => {
  it("lists the Form's fields with the ref it posts under", () => {
    const [form] = surfaceForms(contact());
    expect(form?.ref).toBe("sec_contact0001:f");
    expect(form?.purpose).toBe("contact");
    expect(form?.fields).toEqual([
      {
        name: "email",
        component: "TextField",
        kind: "email",
        required: true,
        autocomplete: "email",
      },
      { name: "message", component: "TextArea", required: false },
    ]);
  });

  it("changes with any text, field or purpose under the Form, and only under it", () => {
    const base = nodeForms({ sections: [contact()] });
    const changed = (s: SurfaceSection) => changedForms(base, nodeForms({ sections: [s] }));
    expect(changed(contact())).toEqual([]);
    expect(changed(contact("Your email")).map((f) => f.ref)).toEqual(["sec_contact0001:f"]);
    expect(changed(contact("Email", { purpose: "quote" }))).toHaveLength(1);
    const outside = contact();
    (outside.components[1] as { props: object }).props = { text: "Another intro." };
    expect(changed(outside)).toEqual([]);
  });

  it("lists a Form added, never one removed", () => {
    const none = nodeForms({});
    const one = nodeForms({ sections: [contact()] });
    expect(changedForms(none, one)).toHaveLength(1);
    expect(changedForms(one, none)).toEqual([]);
  });

  it("finds Forms in a body's surface fences", () => {
    const markdown = fenced("ask");
    expect([...nodeForms({ markdown }).keys()]).toEqual(["ask:f"]);
  });
});

async function open() {
  const sql = await BetterSqlite3Driver.open(":memory:");
  const store = new SiteGraphStore({
    sql,
    blobs: new MemoryBlobStore(),
    catalog: CATALOG_SUPPORTED,
  });
  await store.init();
  const site = (await seedStarterSite(store, { name: "Forms", slug: "forms" })) as Site;
  return { store, site };
}

const pageInput = (site: Site, sections: Section[]) =>
  ({
    siteId: site.id,
    path: "/contact",
    title: "Contact",
    locale: site.defaultLocale,
    status: "published",
    sections,
  }) as never;

/** A markdown body holding the contact surface as a ```surface fence. */
const fenced = (id: string) =>
  [
    "Ask us.",
    "",
    `\`\`\`surface {"id":"${id}","catalog":"blog@1"}`,
    ...contact().components.map((c) => JSON.stringify(c)),
    "```",
    "",
  ].join("\n");

const refused = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(InvariantError);
  expect((e as InvariantError).code).toBe("missing_scope");
  return (e as InvariantError).details;
};

describe("the write rule (forms:write)", () => {
  it("refuses a Form added or changed by a writer without forms:write", async () => {
    const { store, site } = await open();
    const limited = withoutFormWrites(store);
    expect(await refused(limited.createPage(site, pageInput(site, [contact()])))).toEqual({
      scope: "forms:write",
      forms: ["sec_contact0001:f"],
    });
    const { page } = await store.createPage(site, pageInput(site, [contact()]));
    await refused(limited.updatePage({ ...page, sections: [contact("Your email")] }));
  });

  it("lets the same writer change everything else, the Form left as it was", async () => {
    const { store, site } = await open();
    const { page } = await store.createPage(site, pageInput(site, [contact()]));
    const limited = withoutFormWrites(store);
    const edited = await limited.updatePage({ ...page, title: "Write to us" });
    expect(edited.title).toBe("Write to us");
    // Removing a Form asks nobody for anything.
    const removed = await limited.updatePage({ ...edited, sections: [] });
    expect(removed.sections).toEqual([]);
    // The view is the store for reads.
    expect((await limited.getPage(page.id))?.rev).toBe(removed.rev);
  });

  it("covers entry bodies and the footer region", async () => {
    const { store, site } = await open();
    const limited = withoutFormWrites(store);
    const body = fenced("ask");
    await refused(
      limited.createContentEntry({
        siteId: site.id,
        collection: "posts",
        slug: "ask",
        title: "Ask",
        locale: site.defaultLocale,
        status: "draft",
        body: { format: "markdown", value: body },
        fields: {},
        tags: [],
        author: { kind: "human", id: "user_formsgate01" },
      } as never),
    );
    const region = { ...contact(), id: "sec_footer00001" };
    const fresh = (await store.getSite(site.id)) as Site;
    await refused(
      limited.updateSite({
        ...fresh,
        chrome: { ...fresh.chrome, footer: { ...fresh.chrome?.footer, region } },
      } as Site),
    );
  });
});

describe("the Forms a publish adds or changes", () => {
  it("compares the working state, or a snapshot, with what is live", async () => {
    const { store, site } = await open();
    const actor = { kind: "human" as const, id: "user_formsgate01" };
    const { page } = await store.createPage(site, pageInput(site, [contact()]));
    const pending = async () =>
      (await pendingFormChanges(store, site.id, await store.pendingChanges(site.id))).map(
        (c) => `${c.node.id}:${c.ref}`,
      );
    expect(await pending()).toEqual([`${page.id}:sec_contact0001:f`]);
    const [change] = await pendingFormChanges(store, site.id, await store.pendingChanges(site.id));
    expect(change && formRefOf(change)).toEqual({
      nodeId: page.id,
      surfaceId: "sec_contact0001",
      componentId: "f",
    });
    const first = await store.createSnapshot(site.id, { actor, reason: "publish" });
    const live = await store.publish((await store.getSite(site.id)) as Site, first.id);
    expect(await pending()).toEqual([]);
    const now = (await store.getPage(page.id)) as Page;
    await store.updatePage({ ...now, title: "Contact us" });
    expect(await pending()).toEqual([]);
    await store.updatePage({
      ...((await store.getPage(page.id)) as Page),
      sections: [contact("Your email")],
    });
    expect(await pending()).toEqual([`${page.id}:sec_contact0001:f`]);
    const second = await store.createSnapshot(site.id, { actor, reason: "publish" });
    const diff = await store.diffSnapshots(live.publishedSnapshotId as string, second.id);
    expect((await snapshotFormChanges(store, site.id, diff)).map((c) => c.ref)).toEqual([
      "sec_contact0001:f",
    ]);
  });
});
