---
"@cloudhal/astro-renderer": patch
"@cloudhal/cli": patch
---

Scroll stories on phones (#288): where the theme stacks a `Scrolly`'s sticky panel above the steps, the current step is now the one the reader sees below the panel, not the one passing beneath it. The motion module (now `/_cloudhal/motion.5.js`, with `motion.4.js` as an alias) measures the panel and puts the line in the middle of the screen below it; beside the steps (wide screens) the band is unchanged. It also writes the panel's tallest height to `--ch-scrolly-panel-h`, which the blog starter uses as the stacked panel's `min-height`, so a shorter card no longer pulls the steps up. Themes created before this get the new line on upgrade without a CSS change; copying the one-line `min-height` rule from the starter's `motion-scroll.css` adds the steadier panel.
