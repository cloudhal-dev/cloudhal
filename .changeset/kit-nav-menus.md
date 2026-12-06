---
"@cloudhal/core-ts": patch
"@cloudhal/astro-renderer": minor
---

Header submenus close the way readers expect (RFC-0055 P5h-a, §11 NavMenu).
- **Names.** A header item's submenu button no longer repeats its link's name. It is the new kit word `navSubmenu` "{label} submenu", in 20 languages (19 drafts await review). `KitChromeWords.submenu` rewords it.
- **Parts.** A menu item with children draws the `data-slot` parts `nav-menu`, `nav-menu-trigger`, `nav-menu-content` and `nav-menu-link`. Menu links mirror `aria-current` as `data-current`.
- **`chrome.3.js`.** `chrome.1.js` and `chrome.2.js` stay aliases. It is 1,898 B gzip, under the 1.9 KB cap.
  - A submenu popover closes when focus leaves both it and its button.
  - Escape closes the innermost open disclosure submenu around focus and returns focus to its summary, before the phone menu closes.
  - Every nav menu mirrors its open state as `data-open`.
  - The header's bar gets `--ch-active-item-inline-start` and `--ch-active-item-inline-size` for its current item (logical, kept by a `ResizeObserver`), for a theme's indicator.
