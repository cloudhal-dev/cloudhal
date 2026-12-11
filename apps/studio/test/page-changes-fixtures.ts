/**
 * RFC-0058 E6's pages: what the person saw last time (`OLD`) and the page now (`NOW`). Since then
 * the title and the SEO title changed, the hero's heading changed, the rich-text section's second
 * block changed (by an agent), the "Old offer" hero was removed and a content list was added; the
 * image section stayed as it was.
 */
import type { BodyBlock, Page, Section } from "@cloudhal/core-contracts";

export const AGENT = { kind: "agent" as const, id: "agk_claude0001", name: "Claude" };
export const blk = (n: number) => `blk_block${String(n).padStart(4, "0")}`;
const block = (n: number, hash: string, by?: BodyBlock["by"]): BodyBlock => ({
  id: blk(n),
  hash: hash.repeat(64),
  ...(by ? { by } : {}),
});

export const HERO = "sec_hero00001";
export const TEXT = "sec_text00001";
export const GONE = "sec_gone00001";
export const IMAGE = "sec_image0001";
export const LIST = "sec_list00001";

const image: Section = {
  id: IMAGE,
  kind: "image",
  image: { src: "/assets/harbour.jpg", alt: "Harbour" },
};

export const page = (patch: Partial<Page> = {}): Page => ({
  schemaVersion: 1,
  id: "page_1",
  siteId: "site_1",
  path: "/",
  title: "Home",
  locale: "en",
  status: "draft",
  sections: [],
  rev: 3,
  createdAt: "2026-12-01T08:00:00Z",
  updatedAt: "2026-12-01T08:00:00Z",
  ...patch,
});

export const OLD = page({
  seo: { title: "Old SEO" },
  sections: [
    { id: HERO, kind: "hero", heading: "Welcome" },
    {
      id: TEXT,
      kind: "richText",
      format: "markdown",
      body: "First block.\n\nSecond block.\n\nThird block.\n",
      blocks: [block(0, "a"), block(1, "b"), block(2, "c")],
    },
    { id: GONE, kind: "hero", heading: "Old offer" },
    image,
  ],
});

export const NOW = page({
  title: "Home page",
  rev: 5,
  seo: { title: "New SEO" },
  sections: [
    { id: HERO, kind: "hero", heading: "Welcome back" },
    {
      id: TEXT,
      kind: "richText",
      format: "markdown",
      body: "First block.\n\nSecond block, again.\n\nThird block.\n",
      blocks: [block(0, "a"), block(1, "d", AGENT), block(2, "c")],
    },
    image,
    { id: LIST, kind: "contentList", collection: "posts", limit: 10, sort: "newest" },
  ],
});
