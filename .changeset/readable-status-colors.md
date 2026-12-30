---
"@cloudhal/astro-renderer": patch
"create-cloudhal": patch
---

Callouts and field errors are readable in the dark scheme. A callout had a fixed light background under light text (1.1:1); its tone is now a tint over the page's own colour, and error text follows the scheme. New projects also get readable corrections and search highlights. A project with its own copy of `blocks.css`, `article.css` or `search.css` keeps its copy: change `bg-sky-50` to `bg-sky-500/10` there, and the other tones the same way.
