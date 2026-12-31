---
"@cloudhal/astro-renderer": patch
"@cloudhal/cli": patch
---

Article dates show the day in the site's time zone (Site settings), and in UTC when none is set. They showed the day of the machine that rendered the page: a post published late in the evening could read November 24 on the live site and November 25 from `cloudhal build`. On a live site with a time zone, dates of posts published near midnight can move by a day.

New for themes: `formatEntryDate(iso, locale, media?.timeZone)` in `@cloudhal/astro-renderer/kit`. An existing site keeps its own `Article.astro`, `EntryList.astro` and `Search.astro` until it takes the new ones (`cloudhal upgrade --files`) or replaces `toLocaleDateString` there by hand; `Search.astro` reads the zone from `view?.media.timeZone`.
