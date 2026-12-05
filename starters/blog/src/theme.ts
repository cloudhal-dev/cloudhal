/**
 * The theme's components (RFC-0050 §6). `@cloudhal/astro-renderer` serves every route, draws the
 * layout and calls these:
 * - `templates`: one component per route kind. Each gets the props listed in its file, plus `view`
 *   (the whole page's data).
 * - `components`: section kinds drawn by your own component instead of the built-in one, e.g.
 *     import MyHero from "./components/MyHero.astro";
 *     components: { contentList: LatestPosts, hero: MyHero }
 * - `blocks`: block types (RFC-0015) rendered by this theme's own components, by type name: the
 *   types this theme declares in `src/blocks.ts`, and any built-in it restyles, e.g.
 *     import Callout from "./components/Callout.astro";
 *     blocks: { callout: Callout, testimonial: Testimonial }
 *   Each gets `{ props, content, contentHtml, media }` (and `section` on pages), in page sections
 *   and inside article and rich-text bodies. Types not listed use Cloudhal's built-in markup.
 *   A surface component (RFC-0020) can be drawn by your own component too, by its name, e.g.
 *   `blocks: { Tabs: MyTabs }`. It gets `SurfaceOverrideProps` (`@cloudhal/astro-renderer/surfaces`):
 *   `{ props, node, media, slots, t }` with the children in its slot. `slots(part, n?)` gives a
 *   part's attributes to spread (`<div {...slots("list")}>`), the `data-slot` hooks and ARIA the
 *   runtime module binds by; `t(key)` prints the kit's words in the page's language.
 *   `cloudhal doctor` and `render_page` say when such a component lacks a slot.
 * - optional: `layout` (wraps `KitLayout` and fills its slots), `head` and `bodyEnd` (bundled
 *   scripts only), `statusPage` (RFC-0043).
 * - `markup`: the surface markup version (RFC-0052 §6). 2 draws Tabs as a real tablist with
 *   `data-slot` parts, loading the small `tabs` module only on pages that have Tabs; 1 (the default
 *   when left out) keeps the older radio markup.
 * The data hooks (`ARCHIVE_PAGE_SIZE`, `NAV_CATEGORIES`, …) are in `settings.ts`, the theme's words
 * in `strings.ts`.
 */
import { defineTheme } from "@cloudhal/astro-renderer/view";
import Archive from "./components/Archive.astro";
import Article from "./components/Article.astro";
import Breadcrumbs from "./components/Breadcrumbs.astro";
import Testimonial from "./components/blocks/Testimonial.astro";
import LatestPosts from "./components/LatestPosts.astro";
import NotFound from "./components/NotFound.astro";
import PostTerms from "./components/PostTerms.astro";
import RelatedPosts from "./components/RelatedPosts.astro";
import Search from "./components/Search.astro";

export default defineTheme({
  templates: {
    entry: Article,
    breadcrumbs: Breadcrumbs,
    postTerms: PostTerms,
    relatedPosts: RelatedPosts,
    archive: Archive,
    search: Search,
    notFound: NotFound,
  },
  // The article lists on pages draw as cards with covers and reading time.
  components: { contentList: LatestPosts },
  blocks: { testimonial: Testimonial },
  markup: 2,
  // RFC-0055 §3: pages below another page show their trail too (`/docs/install`: Home › Docs › Install).
  breadcrumbs: { pages: true },
});
