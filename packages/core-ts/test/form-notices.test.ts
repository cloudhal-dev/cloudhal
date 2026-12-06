/**
 * RFC-0053 §7 (kept by RFC-0057 §8): which fields are personal, which Forms lack their purpose's
 * notice, the notice's text by language, and the store raising a notice's version when its text
 * changes (never on a write that leaves it as it was).
 */
import type { FormNotice, Site } from "@cloudhal/core-contracts";
import { MemoryBlobStore } from "@cloudhal/storage";
import { BetterSqlite3Driver } from "@cloudhal/storage/sqlite";
import { describe, expect, it } from "vitest";
import {
  formsMissingNotice,
  isPersonalField,
  noticeOf,
  noticeText,
  stampNotices,
} from "../src/form-notices.ts";
import { seedStarterSite } from "../src/seed.ts";
import { SiteGraphStore } from "../src/store.ts";

const notice = (en: string, version = 1): FormNotice => ({ version, text: { en } });

describe("form notices", () => {
  it("counts email and phone fields and personal autocomplete tokens as personal", () => {
    expect(isPersonalField({ component: "TextField", kind: "email" })).toBe(true);
    expect(isPersonalField({ component: "TextField", kind: "tel" })).toBe(true);
    expect(isPersonalField({ component: "TextField", kind: "url" })).toBe(false);
    expect(isPersonalField({ component: "TextField" })).toBe(false);
    expect(isPersonalField({ component: "TextField", autocomplete: "given-name" })).toBe(true);
    expect(isPersonalField({ component: "DateField", autocomplete: "bday" })).toBe(true);
    expect(isPersonalField({ component: "TextField", autocomplete: "organization" })).toBe(false);
    expect(isPersonalField({ component: "Select", autocomplete: "off" })).toBe(false);
    expect(isPersonalField({ component: "TextArea" })).toBe(false);
  });

  it("names the Forms that ask for something personal without their purpose's notice", () => {
    const personal = {
      purpose: "contact",
      fields: [{ component: "TextField", kind: "email" }],
    };
    const plain = { purpose: "feedback", fields: [{ component: "TextArea" }] };
    expect(formsMissingNotice(undefined, [personal, plain])).toEqual([personal]);
    const site = { forms: { notices: { contact: notice("We answer and delete it.") } } };
    expect(formsMissingNotice(site, [personal, plain])).toEqual([]);
    expect(formsMissingNotice(site, [{ ...personal, purpose: "quote" }])).toHaveLength(1);
    expect(noticeOf(site, "contact")?.version).toBe(1);
  });

  it("reads the text in the page's language, else the site's, else the first", () => {
    const n: FormNotice = { version: 2, text: { tr: "Yanıtlıyoruz.", en: "We answer." } };
    expect(noticeText(n, "tr", "en")).toBe("Yanıtlıyoruz.");
    expect(noticeText(n, "de", "en")).toBe("We answer.");
    expect(noticeText(n, "de", "fr")).toBe("Yanıtlıyoruz.");
  });

  it("stamps versions: new at 1, unchanged kept, changed raised, the sent one ignored", () => {
    const stored = { notices: { contact: notice("A", 3), quote: notice("Q", 1) } };
    const next = {
      notices: { contact: notice("A", 9), quote: notice("Q2", 1), rsvp: notice("R", 7) },
    };
    expect(stampNotices(next, stored).notices).toEqual({
      contact: notice("A", 3),
      quote: notice("Q2", 2),
      rsvp: notice("R", 1),
    });
    expect(stampNotices({ privacy: "/privacy" }, stored)).toEqual({ privacy: "/privacy" });
  });

  it("is raised by the store when a site write changes the text", async () => {
    const sql = await BetterSqlite3Driver.open(":memory:");
    const store = new SiteGraphStore({ sql, blobs: new MemoryBlobStore() });
    await store.init();
    const seeded = await seedStarterSite(store, { name: "Notices", slug: "notices" });
    const write = async (text: string) => {
      const site = (await store.getSite(seeded.id)) as Site;
      return store.updateSite({ ...site, forms: { notices: { contact: notice(text, 1) } } });
    };
    expect((await write("First")).forms?.notices?.contact?.version).toBe(1);
    expect((await write("First")).forms?.notices?.contact?.version).toBe(1);
    expect((await write("Second")).forms?.notices?.contact?.version).toBe(2);
  });
});
