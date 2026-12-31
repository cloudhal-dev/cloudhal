/** #1021: an article's day is the site's, whatever zone the machine that renders it is in. */
import type { ContentEntry, Site } from "@cloudhal/core-contracts";
import { afterEach, describe, expect, it } from "vitest";
import { formatEntryDate } from "../src/kit.ts";
import { renderEntryArticle } from "../src/markdown.ts";
import { renderEntryPreview } from "../src/preview.ts";

/** Late on November 24 in UTC, already the 25th in Istanbul, still the 24th in New York. */
const AT = "2026-11-24T22:01:54.334Z";
const MACHINES = ["UTC", "Europe/Istanbul", "America/Los_Angeles"];
const machine = process.env.TZ;

/** What `render` gives on machines in different zones. */
const everywhere = (render: () => string) =>
  new Set(
    MACHINES.map((zone) => {
      process.env.TZ = zone;
      return render();
    }),
  );

afterEach(() => {
  if (machine === undefined) delete process.env.TZ;
  else process.env.TZ = machine;
});

const entry = {
  id: "entry_AAAAAAAAAAAAAAAAAAAA",
  title: "Late",
  slug: "late",
  collection: "posts",
  status: "published",
  locale: "en",
  body: { format: "markdown", value: "Text." },
  author: { kind: "human", id: "user_1", name: "Ada" },
  createdAt: AT,
  updatedAt: AT,
  publishedAt: AT,
} as unknown as ContentEntry;
const site = {
  id: "site_AAAAAAAAAAAAAAAAAAAA",
  name: "Site",
  slug: "site",
  defaultLocale: "en",
  locales: ["en"],
  timeZone: "Europe/Istanbul",
} as unknown as Site;

describe("formatEntryDate", () => {
  it("shows the day in the site's zone, and in UTC without one", () => {
    expect(everywhere(() => new Date(AT).toLocaleDateString("en")).size).toBe(2); // the zones differ
    for (const [zone, day] of [
      ["Europe/Istanbul", "November 25, 2026"],
      ["America/New_York", "November 24, 2026"],
      [undefined, "November 24, 2026"],
    ] as const)
      expect([...everywhere(() => formatEntryDate(AT, "en", zone))]).toEqual([day]);
    expect(formatEntryDate(AT, "tr", "Europe/Istanbul")).toBe("25 Kasım 2026");
  });

  it("keeps a day without a time, and survives an unknown zone or no date", () => {
    expect(formatEntryDate("2026-11-25", "en", "America/New_York")).toBe("November 25, 2026");
    expect(formatEntryDate(AT, "en", "Mars/Olympus")).toBe("November 24, 2026");
    expect(formatEntryDate("soon", "en", "UTC")).toBe("");
  });
});

describe("what draws it", () => {
  it("the article's header, live and in a preview", () => {
    const live = everywhere(() =>
      renderEntryArticle(entry, "en", { locale: "en", timeZone: site.timeZone }),
    );
    expect([...live]).toEqual([expect.stringContaining(">November 25, 2026</time>")]);
    const preview = everywhere(() => renderEntryPreview(site, entry).html);
    expect([...preview]).toEqual([expect.stringContaining(">November 25, 2026</time>")]);
  });
});
