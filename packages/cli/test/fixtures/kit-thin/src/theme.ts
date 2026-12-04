/**
 * RFC-0050 §6 (kit-thin fixture): the theme as kit mode reads it. `defineTheme` names the
 * templates (each gets the props the starter's route gave it, plus `view`), the section and block
 * components; the data hooks live in `settings.ts`. `strings` stays a named export here too,
 * because the starter's `EntryList` imports it from this file.
 */
import { defineTheme } from "@cloudhal/astro-renderer/view";
import Archive from "./components/Archive.astro";
import Article from "./components/Article.astro";
import Breadcrumbs from "./components/Breadcrumbs.astro";
import PromoHero from "./components/blocks/PromoHero.astro";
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
  components: { contentList: LatestPosts },
  blocks: { testimonial: Testimonial, "promo-hero": PromoHero },
});

export { strings, type ThemeStrings } from "./strings.ts";
